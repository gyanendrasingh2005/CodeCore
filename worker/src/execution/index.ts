import fs from "fs";
import path from "path";
import { EXECUTION_LIMITS } from "../config.ts";
import {
    classifyCompiledRun,
    classifyInterpretedRun,
    formatCompileFailure,
    formatFailureOutput,
    statusToVerdict,
} from "./classify.ts";
import {
    compareOutput,
    extractCompilerWarnings,
    parseCompilerDiagnostics,
} from "./diagnostics.ts";
import { runProcess } from "./process.ts";
import {
    cleanupRunDir,
    createIsolatedRunDir,
    writeUserSourceFile,
} from "./sandbox.ts";
import type {
    CompilerDiagnostic,
    ExecutionLimits,
    RunOptions,
    RunResult,
    RunSubmissionOverrides,
    SubmissionOutcome,
    SubmissionStatus,
    TestCaseInput,
    TestCaseResult,
} from "./types.ts";

interface CompileMetadata {
    compileTimeMs: number | null;
    compileExitCode: number | null;
    compilerOutput: string | null;
    compilerWarnings: string | null;
    diagnostics: CompilerDiagnostic[];
    sanitizerEnabled: boolean;
}

const EMPTY_COMPILE_META: CompileMetadata = {
    compileTimeMs: null,
    compileExitCode: null,
    compilerOutput: null,
    compilerWarnings: null,
    diagnostics: [],
    sanitizerEnabled: false,
};

const STRICT_STDIN_MARKER = ".cc_strict_stdin";

// Injected via `g++ -include` ONLY when strictInput=true. Inspects std::cin
// directly in atexit() so it works even with ios::sync_with_stdio(false) and
// writes findings to an isolated marker file without polluting stdout/stderr.
function buildStrictStdinHeader(markerPath: string): string {
    const escapedPath = markerPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `#pragma GCC system_header
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <string>

namespace {
void __cc_check_strict_stdin() {
    const bool cin_failed = std::cin.fail();
    const bool cin_eof = std::cin.eof();
    std::cin.clear();

    std::string remaining;
    char ch = 0;
    while (std::cin.get(ch)) {
        if (!std::isspace(static_cast<unsigned char>(ch))) {
            remaining.push_back(ch);
            while (remaining.size() < 200 && std::cin.get(ch)) {
                remaining.push_back(ch);
            }
            break;
        }
    }

    // Trim trailing whitespace from preview snippet for cleaner display.
    while (!remaining.empty() && std::isspace(static_cast<unsigned char>(remaining.back()))) {
        remaining.pop_back();
    }

    std::FILE* fp = std::fopen("${escapedPath}", "wb");
    if (!fp) return;

    if (!remaining.empty()) {
        if (cin_failed) {
            std::fprintf(fp, "FAIL_AND_UNUSED:%s", remaining.c_str());
        } else {
            std::fprintf(fp, "UNUSED:%s", remaining.c_str());
        }
    } else if (cin_failed && cin_eof) {
        std::fprintf(fp, "FAIL_EOF");
    } else if (cin_failed) {
        std::fprintf(fp, "FAIL");
    }
    std::fclose(fp);
}

struct __CCStrictStdinRegistrar {
    __CCStrictStdinRegistrar() { std::atexit(__cc_check_strict_stdin); }
};
static __CCStrictStdinRegistrar __cc_strict_stdin_registrar;
}
`;
}

function readStrictStdinDiagnostic(markerPath: string): {
    verdictOverride: string | null;
    message: string | null;
} {
    if (!fs.existsSync(markerPath)) {
        return { verdictOverride: null, message: null };
    }
    const raw = fs.readFileSync(markerPath, "utf8").replaceAll("\0", "").trim();
    try {
        fs.unlinkSync(markerPath);
    } catch {
        // Cleaned up with runDir anyway.
    }

    if (raw.startsWith("FAIL_AND_UNUSED:")) {
        const snippet = raw.slice("FAIL_AND_UNUSED:".length);
        return {
            verdictOverride: "Input Parsing Failed",
            message: `[Strict Input] Input parsing failed; unconsumed input: "${snippet}"`,
        };
    }
    if (raw.startsWith("UNUSED:")) {
        const snippet = raw.slice("UNUSED:".length);
        return {
            verdictOverride: "Unused Input Detected",
            message: `[Strict Input] Unused input detected: "${snippet}"`,
        };
    }
    if (raw === "FAIL_EOF") {
        return {
            verdictOverride: null,
            message:
                "[Strict Input Note] Input stream hit EOF with failbit set (normal for while(cin >> x) loops, or indicates missing input).",
        };
    }
    if (raw === "FAIL") {
        return {
            verdictOverride: "Input Parsing Failed",
            message: "[Strict Input] Input stream entered fail state during execution.",
        };
    }
    return { verdictOverride: null, message: null };
}

function applyStrictStdin(
    outcome: SubmissionOutcome,
    markerPath: string | null
): SubmissionOutcome {
    if (!markerPath || outcome.status !== "success") return outcome;
    const check = readStrictStdinDiagnostic(markerPath);
    if (!check.message) return outcome;

    const nextOutput = outcome.output.trimEnd()
        ? `${outcome.output.trimEnd()}\n\n${check.message}`
        : check.message;
    const nextStderr = outcome.stderr.trimEnd()
        ? `${outcome.stderr.trimEnd()}\n${check.message}`
        : check.message;

    return {
        ...outcome,
        output: nextOutput,
        stderr: nextStderr,
        verdict:
            outcome.verdict === "Accepted" && check.verdictOverride === null
                ? outcome.verdict
                : (check.verdictOverride ?? outcome.verdict),
    };
}

function buildCompileMeta(
    compile: RunResult,
    language: "cpp" | "java",
    sanitizerEnabled: boolean
): CompileMetadata {
    const raw = compile.output.trim();
    const diagnostics = parseCompilerDiagnostics(compile.output, language);
    return {
        compileTimeMs: compile.durationMs,
        compileExitCode: compile.exitCode,
        compilerOutput: raw.length > 0 ? raw : null,
        compilerWarnings: extractCompilerWarnings(diagnostics),
        diagnostics,
        sanitizerEnabled,
    };
}

function handleCompileError(
    compile: RunResult,
    meta: CompileMetadata,
    limits: ExecutionLimits
): SubmissionOutcome | null {
    if (compile.timedOut) {
        return {
            output: formatFailureOutput(compile, "time_limit_exceeded", limits),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "time_limit_exceeded",
            verdict: statusToVerdict("time_limit_exceeded", false),
            executionTimeMs: null,
            memoryKb: null,
            exitCode: compile.exitCode,
            signal: compile.signal,
            timeLimitMs: limits.timeoutMs,
            memoryLimitMb: limits.memoryLimitMb,
            ...meta,
            testResults: null,
            passedTests: null,
            totalTests: null,
        };
    }

    if (compile.spawnError) {
        return {
            output: formatCompileFailure(compile),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "failure",
            verdict: statusToVerdict("failure", false),
            executionTimeMs: null,
            memoryKb: null,
            exitCode: compile.exitCode,
            signal: compile.signal,
            timeLimitMs: limits.timeoutMs,
            memoryLimitMb: limits.memoryLimitMb,
            ...meta,
            testResults: null,
            passedTests: null,
            totalTests: null,
        };
    }

    if (compile.exitCode !== 0 || compile.signal) {
        return {
            output: formatCompileFailure(compile),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "compile_error",
            verdict: statusToVerdict("compile_error", false),
            executionTimeMs: null,
            memoryKb: null,
            exitCode: compile.exitCode,
            signal: compile.signal,
            timeLimitMs: limits.timeoutMs,
            memoryLimitMb: limits.memoryLimitMb,
            ...meta,
            testResults: null,
            passedTests: null,
            totalTests: null,
        };
    }

    return null;
}

function finalizeSingleRun(
    run: RunResult,
    status: SubmissionStatus,
    limits: ExecutionLimits,
    meta: CompileMetadata
): SubmissionOutcome {
    return {
        output: status === "success" ? run.output : formatFailureOutput(run, status, limits),
        stdout: run.stdout,
        stderr: run.stderr,
        status,
        verdict: statusToVerdict(status, false),
        executionTimeMs: run.durationMs,
        memoryKb: run.peakMemoryKb,
        exitCode: run.exitCode,
        signal: run.signal,
        timeLimitMs: limits.timeoutMs,
        memoryLimitMb: limits.memoryLimitMb,
        ...meta,
        testResults: null,
        passedTests: null,
        totalTests: null,
    };
}

async function evaluateTestCases(
    command: string,
    args: string[],
    testCases: TestCaseInput[],
    classify: (run: RunResult) => SubmissionStatus,
    baseOptions: RunOptions,
    limits: ExecutionLimits,
    meta: CompileMetadata
): Promise<SubmissionOutcome> {
    const results: TestCaseResult[] = [];
    let passedCount = 0;
    let maxTimeMs = 0;
    let maxMemoryKb: number | null = null;
    let overallStatus: SubmissionStatus = "success";
    let firstFailureRun: RunResult | null = null;
    let firstFailureHidden = false;

    for (let i = 0; i < testCases.length; i++) {
        const tc = testCases[i]!;
        const run = await runProcess(command, args, {
            ...baseOptions,
            input: tc.input,
        });
        const runStatus = classify(run);
        maxTimeMs = Math.max(maxTimeMs, run.durationMs);
        if (run.peakMemoryKb !== null) {
            maxMemoryKb =
                maxMemoryKb === null
                    ? run.peakMemoryKb
                    : Math.max(maxMemoryKb, run.peakMemoryKb);
        }

        const passed =
            runStatus === "success" && compareOutput(run.stdout, tc.expectedOutput);
        const caseStatus: SubmissionStatus =
            runStatus !== "success"
                ? runStatus
                : passed
                  ? "success"
                  : "wrong_answer";

        const isHidden = Boolean(tc.isHidden);
        if (passed) {
            passedCount++;
        } else if (overallStatus === "success") {
            overallStatus = caseStatus;
            firstFailureRun = run;
            firstFailureHidden = isHidden;
        }
        results.push({
            index: i + 1,
            passed,
            status: caseStatus,
            executionTimeMs: run.durationMs,
            memoryKb: run.peakMemoryKb,
            exitCode: run.exitCode,
            signal: run.signal,
            isHidden,
            // Never expose hidden test inputs, expected outputs, or actual outputs.
            ...(isHidden
                ? {}
                : {
                      input: tc.input ?? "",
                      expectedOutput: tc.expectedOutput,
                      actualOutput: run.stdout,
                  }),
        });
    }

    const summary = `Verdict: ${statusToVerdict(overallStatus, true)}\nPassed: ${passedCount} / ${testCases.length}`;
    const detail =
        overallStatus === "wrong_answer" ||
        overallStatus === "success" ||
        !firstFailureRun ||
        firstFailureHidden
            ? summary
            : `${formatFailureOutput(firstFailureRun, overallStatus, limits)}\n\n${summary}`;

    return {
        output: detail,
        stdout: firstFailureHidden ? "" : (firstFailureRun?.stdout ?? ""),
        stderr: firstFailureHidden ? "" : (firstFailureRun?.stderr ?? ""),
        status: overallStatus,
        verdict: statusToVerdict(overallStatus, true),
        executionTimeMs: maxTimeMs,
        memoryKb: maxMemoryKb,
        exitCode: firstFailureRun?.exitCode ?? 0,
        signal: firstFailureRun?.signal ?? null,
        timeLimitMs: limits.timeoutMs,
        memoryLimitMb: limits.memoryLimitMb,
        ...meta,
        testResults: results,
        passedTests: passedCount,
        totalTests: testCases.length,
    };
}

function buildEffectiveTestCases(
    input: string | undefined,
    overrides?: RunSubmissionOverrides
): TestCaseInput[] | null {
    if (overrides?.testCases && overrides.testCases.length > 0) {
        return overrides.testCases;
    }
    if (typeof overrides?.expectedOutput === "string") {
        return [{ input: input ?? "", expectedOutput: overrides.expectedOutput, isHidden: false }];
    }
    return null;
}

/**
 * Compiles (when applicable) and executes a submission inside an isolated
 * temporary directory owned by the unprivileged "runner" user.
 */
export async function runSubmission(
    language: string,
    code: string,
    input: string | undefined,
    codeRootDir: string = path.join(process.cwd(), "code"),
    overrides?: RunSubmissionOverrides
): Promise<SubmissionOutcome> {
    const limits: ExecutionLimits = {
        timeoutMs: overrides?.timeoutMs ?? EXECUTION_LIMITS.defaultTimeoutMs,
        memoryLimitMb: overrides?.memoryLimitMb ?? EXECUTION_LIMITS.defaultMemoryLimitMb,
        maxOutputLength:
            overrides?.maxOutputLength ?? EXECUTION_LIMITS.defaultMaxOutputLength,
    };

    const sanitizerEnabled = language === "cpp" && Boolean(overrides?.enableSanitizers);
    const effectiveTests = buildEffectiveTestCases(input, overrides);
    const runDir = createIsolatedRunDir(codeRootDir);

    const baseOptions: RunOptions = {
        cwd: runDir,
        dropPrivileges: true,
        ...limits,
        ...(sanitizerEnabled
            ? {
                  extraEnv: {
                      ASAN_OPTIONS: "detect_leaks=0:halt_on_error=1",
                      UBSAN_OPTIONS: "print_stacktrace=1:halt_on_error=1",
                  },
              }
            : {}),
    };
    const execOptions: RunOptions = { ...baseOptions, input };
    const compileOptions: RunOptions = {
        ...baseOptions,
        memoryLimitMb: Math.max(limits.memoryLimitMb, 512),
    };

    try {
        switch (language) {
            case "cpp": {
                const filepath = path.join(runDir, "main.cpp");
                const binaryName = process.platform === "win32" ? "out.exe" : "out";
                const outputpath = path.join(runDir, binaryName);
                writeUserSourceFile(filepath, code);

                const strictInputEnabled = overrides?.strictInput ?? true;
                const strictHeaderPath = path.join(runDir, "cc_strict_stdin.hpp");
                const strictMarkerPath = strictInputEnabled
                    ? path.join(runDir, STRICT_STDIN_MARKER)
                    : null;
                if (strictMarkerPath) {
                    writeUserSourceFile(
                        strictHeaderPath,
                        buildStrictStdinHeader(strictMarkerPath)
                    );
                }

                const args = [
                    "-Wall",
                    "-Wextra",
                    ...(strictMarkerPath ? ["-include", strictHeaderPath] : []),
                    ...(sanitizerEnabled
                        ? ["-fsanitize=address,undefined", "-fno-omit-frame-pointer"]
                        : []),
                    filepath,
                    "-o",
                    outputpath,
                ];
                const compile = await runProcess("g++", args, compileOptions);
                const meta = buildCompileMeta(compile, "cpp", sanitizerEnabled);
                const failedCompile = handleCompileError(compile, meta, limits);
                if (failedCompile) return failedCompile;

                if (effectiveTests) {
                    const testOutcome = await evaluateTestCases(
                        outputpath,
                        [],
                        effectiveTests,
                        (r) => classifyCompiledRun(r, "cpp", sanitizerEnabled),
                        baseOptions,
                        limits,
                        meta
                    );
                    return effectiveTests.length === 1 && !effectiveTests[0]?.isHidden
                        ? applyStrictStdin(testOutcome, strictMarkerPath)
                        : testOutcome;
                }

                const run = await runProcess(outputpath, [], execOptions);
                const singleOutcome = finalizeSingleRun(
                    run,
                    classifyCompiledRun(run, "cpp", sanitizerEnabled),
                    limits,
                    meta
                );
                return applyStrictStdin(singleOutcome, strictMarkerPath);
            }

            case "java": {
                const filepath = path.join(runDir, "Main.java");
                writeUserSourceFile(filepath, code);

                const compile = await runProcess("javac", ["-Xlint:all", filepath], compileOptions);
                const meta = buildCompileMeta(compile, "java", false);
                const failedCompile = handleCompileError(compile, meta, limits);
                if (failedCompile) return failedCompile;

                if (effectiveTests) {
                    return await evaluateTestCases(
                        "java",
                        ["-cp", runDir, "Main"],
                        effectiveTests,
                        (r) => classifyCompiledRun(r, "java"),
                        baseOptions,
                        limits,
                        meta
                    );
                }

                const run = await runProcess("java", ["-cp", runDir, "Main"], execOptions);
                return finalizeSingleRun(run, classifyCompiledRun(run, "java"), limits, meta);
            }

            case "js": {
                const filepath = path.join(runDir, "main.js");
                writeUserSourceFile(filepath, code);

                if (effectiveTests) {
                    return await evaluateTestCases(
                        "node",
                        [filepath],
                        effectiveTests,
                        classifyInterpretedRun,
                        baseOptions,
                        limits,
                        EMPTY_COMPILE_META
                    );
                }

                const run = await runProcess("node", [filepath], execOptions);
                return finalizeSingleRun(
                    run,
                    classifyInterpretedRun(run),
                    limits,
                    EMPTY_COMPILE_META
                );
            }

            case "python": {
                const filepath = path.join(runDir, "main.py");
                writeUserSourceFile(filepath, code);

                const pythonBin = process.env.PYTHON_BIN || "python3";
                if (effectiveTests) {
                    return await evaluateTestCases(
                        pythonBin,
                        [filepath],
                        effectiveTests,
                        classifyInterpretedRun,
                        baseOptions,
                        limits,
                        EMPTY_COMPILE_META
                    );
                }

                const run = await runProcess(pythonBin, [filepath], execOptions);
                return finalizeSingleRun(
                    run,
                    classifyInterpretedRun(run),
                    limits,
                    EMPTY_COMPILE_META
                );
            }

            default:
                return {
                    output: "Unsupported language",
                    stdout: "",
                    stderr: "Unsupported language",
                    status: "failure",
                    verdict: statusToVerdict("failure", false),
                    executionTimeMs: null,
                    memoryKb: null,
                    exitCode: null,
                    signal: null,
                    timeLimitMs: limits.timeoutMs,
                    memoryLimitMb: limits.memoryLimitMb,
                    ...EMPTY_COMPILE_META,
                    testResults: null,
                    passedTests: null,
                    totalTests: null,
                };
        }
    } finally {
        cleanupRunDir(runDir);
    }
}

export {
    classifyCompiledRun,
    classifyInterpretedRun,
    formatCompileFailure,
    formatFailureOutput,
    formatSignalMessage,
    statusToVerdict,
} from "./classify.ts";
export {
    compareOutput,
    extractCompilerWarnings,
    normalizeForComparison,
    parseCompilerDiagnostics,
} from "./diagnostics.ts";
export { runProcess } from "./process.ts";
export type {
    CompilerDiagnostic,
    DiagnosticSeverity,
    ExecutionLimits,
    RunOptions,
    RunResult,
    RunSubmissionOverrides,
    SubmissionOutcome,
    SubmissionStatus,
    TestCaseInput,
    TestCaseResult,
} from "./types.ts";
