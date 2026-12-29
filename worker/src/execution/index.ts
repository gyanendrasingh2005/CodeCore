import path from "path";
import { EXECUTION_LIMITS } from "../config.ts";
import {
    classifyCompiledRun,
    classifyInterpretedRun,
    formatCompileFailure,
    formatFailureOutput,
} from "./classify.ts";
import { runProcess } from "./process.ts";
import {
    cleanupRunDir,
    createIsolatedRunDir,
    writeUserSourceFile,
} from "./sandbox.ts";
import type {
    ExecutionLimits,
    RunOptions,
    RunResult,
    SubmissionOutcome,
    SubmissionStatus,
} from "./types.ts";

const NO_RUN_METRICS = { executionTimeMs: null, memoryKb: null } as const;

function finalizeRunOutcome(
    run: RunResult,
    status: SubmissionStatus,
    limits: ExecutionLimits
): SubmissionOutcome {
    return {
        output: status === "success" ? run.output : formatFailureOutput(run, status, limits),
        stdout: run.stdout,
        stderr: run.stderr,
        status,
        executionTimeMs: run.durationMs,
        memoryKb: run.peakMemoryKb,
        exitCode: run.exitCode,
        signal: run.signal,
    };
}

function handleCompileError(
    compile: RunResult,
    limits: ExecutionLimits
): SubmissionOutcome | null {
    if (compile.timedOut) {
        return {
            output: formatFailureOutput(compile, "time_limit_exceeded", limits),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "time_limit_exceeded",
            ...NO_RUN_METRICS,
            exitCode: compile.exitCode,
            signal: compile.signal,
        };
    }
    if (compile.spawnError) {
        return {
            output: formatCompileFailure(compile),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "failure",
            ...NO_RUN_METRICS,
            exitCode: compile.exitCode,
            signal: compile.signal,
        };
    }
    if (compile.exitCode !== 0 || compile.signal) {
        return {
            output: formatCompileFailure(compile),
            stdout: compile.stdout,
            stderr: compile.stderr,
            status: "compile_error",
            ...NO_RUN_METRICS,
            exitCode: compile.exitCode,
            signal: compile.signal,
        };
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
    overrides?: Partial<ExecutionLimits>
): Promise<SubmissionOutcome> {
    const limits: ExecutionLimits = {
        timeoutMs: overrides?.timeoutMs ?? EXECUTION_LIMITS.defaultTimeoutMs,
        memoryLimitMb: overrides?.memoryLimitMb ?? EXECUTION_LIMITS.defaultMemoryLimitMb,
        maxOutputLength:
            overrides?.maxOutputLength ?? EXECUTION_LIMITS.defaultMaxOutputLength,
    };

    const runDir = createIsolatedRunDir(codeRootDir);
    const baseOptions: RunOptions = {
        cwd: runDir,
        dropPrivileges: true,
        ...limits,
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

                const compile = await runProcess("g++", [filepath, "-o", outputpath], compileOptions);
                const failedCompile = handleCompileError(compile, limits);
                if (failedCompile) return failedCompile;

                const run = await runProcess(outputpath, [], execOptions);
                return finalizeRunOutcome(run, classifyCompiledRun(run, "cpp"), limits);
            }

            case "java": {
                const filepath = path.join(runDir, "Main.java");
                writeUserSourceFile(filepath, code);

                const compile = await runProcess("javac", [filepath], compileOptions);
                const failedCompile = handleCompileError(compile, limits);
                if (failedCompile) return failedCompile;

                const run = await runProcess("java", ["-cp", runDir, "Main"], execOptions);
                return finalizeRunOutcome(run, classifyCompiledRun(run, "java"), limits);
            }

            case "js": {
                const filepath = path.join(runDir, "main.js");
                writeUserSourceFile(filepath, code);

                const run = await runProcess("node", [filepath], execOptions);
                return finalizeRunOutcome(run, classifyInterpretedRun(run), limits);
            }

            case "python": {
                const filepath = path.join(runDir, "main.py");
                writeUserSourceFile(filepath, code);

                const pythonBin = process.env.PYTHON_BIN || "python3";
                const run = await runProcess(pythonBin, [filepath], execOptions);
                return finalizeRunOutcome(run, classifyInterpretedRun(run), limits);
            }

            default:
                return {
                    output: "Unsupported language",
                    stdout: "",
                    stderr: "Unsupported language",
                    status: "failure",
                    ...NO_RUN_METRICS,
                    exitCode: null,
                    signal: null,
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
} from "./classify.ts";
export { runProcess } from "./process.ts";
export type {
    ExecutionLimits,
    RunOptions,
    RunResult,
    SubmissionOutcome,
    SubmissionStatus,
} from "./types.ts";
