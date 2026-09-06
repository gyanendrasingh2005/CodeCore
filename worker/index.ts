import "dotenv/config";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { createClient } from "redis";
import { prisma } from "./db";

const REDIS_URL = process.env.REDIS_URL;
const EXECUTION_TIMEOUT_MS = Number(process.env.EXECUTION_TIMEOUT_MS) || 10_000;
const MAX_OUTPUT_LENGTH = 50_000; // cap buffered stdout/stderr to avoid OOM on runaway output
const MEMORY_POLL_INTERVAL_MS = 50;

type SubmissionStatus =
    | "success"
    | "compile_error"
    | "runtime_error"
    | "time_limit_exceeded"
    | "failure";

const redisClient = createClient(REDIS_URL ? { url: REDIS_URL } : undefined);

redisClient.on("error", (err) => {
    console.error("Redis error:", err);
});

await redisClient.connect();

const codeDir = path.join(process.cwd(), "code");
fs.mkdirSync(codeDir, { recursive: true });

interface RunOptions {
    /** Custom stdin to feed the process, mirroring a "Custom Input" box. */
    input?: string;
}

interface RunResult {
    output: string;
    exitCode: number | null;
    timedOut: boolean;
    durationMs: number;
    /** Approximate peak resident-set size in KB. null if it couldn't be measured
     *  (e.g. running outside Linux, where /proc doesn't exist). */
    peakMemoryKb: number | null;
}

/**
 * Spawns a command with:
 *  - a hard wall-clock timeout that kills the ENTIRE process group (not just
 *    the direct child), so a submission that forks/execs further can't
 *    survive the timeout and leak;
 *  - a cap on buffered output, so flooding stdout can't OOM the worker;
 *  - optional stdin piping for "Custom Input";
 *  - lightweight peak-memory sampling via /proc/<pid>/status.
 */
function runProcess(
    command: string,
    args: string[],
    options: RunOptions = {}
): Promise<RunResult> {
    return new Promise((resolve) => {
        const startedAt = Date.now();
        // Process groups (and negative-PID kill) are POSIX-only. On Windows
        // we fall back to killing just the direct child.
        const canUseProcessGroup = process.platform !== "win32";

        const child = spawn(command, args, canUseProcessGroup ? { detached: true } : {});

        let output = "";
        let settled = false;
        let timedOut = false;
        let peakMemoryKb: number | null = null;

        function killChild() {
            try {
                if (canUseProcessGroup && typeof child.pid === "number") {
                    process.kill(-child.pid, "SIGKILL");
                } else {
                    child.kill("SIGKILL");
                }
            } catch {
                // Already exited — nothing to do.
            }
        }

        const timer = setTimeout(() => {
            timedOut = true;
            killChild();
        }, EXECUTION_TIMEOUT_MS);

        const memoryPoll = setInterval(() => {
            if (typeof child.pid !== "number") return;
            try {
                const status = fs.readFileSync(`/proc/${child.pid}/status`, "utf8");
                const match = /VmRSS:\s*(\d+)\s*kB/.exec(status);
                if (match) {
                    const rssKb = Number(match[1]);
                    if (peakMemoryKb === null || rssKb > peakMemoryKb) {
                        peakMemoryKb = rssKb;
                    }
                }
            } catch {
                // /proc unavailable (non-Linux) or process already exited — ignore.
            }
        }, MEMORY_POLL_INTERVAL_MS);

        const appendOutput = (chunk: Buffer) => {
            if (output.length >= MAX_OUTPUT_LENGTH) return;
            output += chunk.toString();
            if (output.length > MAX_OUTPUT_LENGTH) {
                output = output.slice(0, MAX_OUTPUT_LENGTH) + "\n... (output truncated)";
            }
        };

        child.stdout.on("data", appendOutput);
        child.stderr.on("data", appendOutput);

        // Writing to stdin after the process has already exited (e.g. a
        // program that never reads input) would otherwise crash the worker
        // with an unhandled EPIPE — swallow it.
        child.stdin.on("error", () => {});

        if (options.input) {
            child.stdin.write(options.input);
        }
        // End stdin regardless, so a program that DOES read stdin but got no
        // custom input sees EOF immediately instead of blocking until the
        // timeout kills it.
        child.stdin.end();

        function finish(exitCode: number | null) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearInterval(memoryPoll);
            resolve({
                output: timedOut
                    ? output + "\n... (execution timed out and was terminated)"
                    : output,
                exitCode,
                timedOut,
                durationMs: Date.now() - startedAt,
                peakMemoryKb,
            });
        }

        child.on("error", (error) => {
            output += error.message;
            finish(null);
        });

        child.on("close", (code) => {
            finish(code);
        });
    });
}

// Interpreted languages (js/python) have no separate compile phase — a
// syntax error and a runtime error both surface as a single non-zero-exit
// process. We classify by pattern-matching the interpreter's own error
// output, which is how it reports the distinction to us.
const SYNTAX_ERROR_PATTERNS: RegExp[] = [
    /SyntaxError/i, // both Node.js and Python raise this exact name
    /IndentationError/i, // Python-specific
];

function classifyInterpretedRun(run: RunResult): SubmissionStatus {
    if (run.timedOut) return "time_limit_exceeded";
    if (run.exitCode === 0) return "success";
    const isSyntaxError = SYNTAX_ERROR_PATTERNS.some((pattern) => pattern.test(run.output));
    return isSyntaxError ? "compile_error" : "runtime_error";
}

function classifyCompiledRun(run: RunResult): SubmissionStatus {
    if (run.timedOut) return "time_limit_exceeded";
    return run.exitCode === 0 ? "success" : "runtime_error";
}

interface SubmissionOutcome {
    output: string;
    status: SubmissionStatus;
    /** null when the submission never reached the "run" phase (e.g. a
     *  compile error) — there's nothing meaningful to time/measure. */
    executionTimeMs: number | null;
    memoryKb: number | null;
}

const NO_RUN_METRICS = { executionTimeMs: null, memoryKb: null } as const;

async function runSubmission(
    language: string,
    code: string,
    input: string | undefined
): Promise<SubmissionOutcome> {
    switch (language) {
        case "cpp": {
            const filepath = path.join(codeDir, "a.cpp");
            const outputpath = path.join(codeDir, "out.exe");
            fs.writeFileSync(filepath, code);

            try {
                const compile = await runProcess("g++", [filepath, "-o", outputpath]);
                if (compile.timedOut) {
                    return { output: compile.output, status: "time_limit_exceeded", ...NO_RUN_METRICS };
                }
                if (compile.exitCode !== 0) {
                    return { output: compile.output, status: "compile_error", ...NO_RUN_METRICS };
                }
                const run = await runProcess(outputpath, [], { input });
                return {
                    output: run.output,
                    status: classifyCompiledRun(run),
                    executionTimeMs: run.durationMs,
                    memoryKb: run.peakMemoryKb,
                };
            } finally {
                if (fs.existsSync(outputpath)) fs.unlinkSync(outputpath);
                if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
            }
        }

        case "java": {
            // Online-judge convention: the submitted code must declare
            // `public class Main`, so the source file can be named
            // predictably (the UI surfaces this requirement to the user).
            const filepath = path.join(codeDir, "Main.java");
            const classfile = path.join(codeDir, "Main.class");
            fs.writeFileSync(filepath, code);

            try {
                const compile = await runProcess("javac", [filepath]);
                if (compile.timedOut) {
                    return { output: compile.output, status: "time_limit_exceeded", ...NO_RUN_METRICS };
                }
                if (compile.exitCode !== 0) {
                    return { output: compile.output, status: "compile_error", ...NO_RUN_METRICS };
                }
                const run = await runProcess("java", ["-cp", codeDir, "Main"], { input });
                return {
                    output: run.output,
                    status: classifyCompiledRun(run),
                    executionTimeMs: run.durationMs,
                    memoryKb: run.peakMemoryKb,
                };
            } finally {
                if (fs.existsSync(classfile)) fs.unlinkSync(classfile);
                if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
            }
        }

        case "js": {
            const filepath = path.join(codeDir, "a.js");
            fs.writeFileSync(filepath, code);
            try {
                const run = await runProcess("node", [filepath], { input });
                return {
                    output: run.output,
                    status: classifyInterpretedRun(run),
                    executionTimeMs: run.durationMs,
                    memoryKb: run.peakMemoryKb,
                };
            } finally {
                if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
            }
        }

        case "python": {
            const filepath = path.join(codeDir, "a.py");
            fs.writeFileSync(filepath, code);
            try {
                // Prefer python3 (the standard binary name on most Linux distros
                // and containers); override via PYTHON_BIN if needed.
                const pythonBin = process.env.PYTHON_BIN || "python3";
                const run = await runProcess(pythonBin, [filepath], { input });
                return {
                    output: run.output,
                    status: classifyInterpretedRun(run),
                    executionTimeMs: run.durationMs,
                    memoryKb: run.peakMemoryKb,
                };
            } finally {
                if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
            }
        }

        default:
            return { output: "Unsupported language", status: "failure", ...NO_RUN_METRICS };
    }
}

async function markFailed(submissionId: string, message: string) {
    try {
        await prisma.submission.update({
            where: { id: submissionId },
            data: { status: "failure", output: message },
        });
    } catch (dbError) {
        console.error("Database update error:", dbError);
    }
}

console.log("Worker started. Waiting for submissions...");

while (true) {
    const response = await redisClient.brPop("problems", 0);
    if (!response) continue;

    let submissionId: string | undefined;

    try {
        const parsed = JSON.parse(response.element);
        submissionId = parsed.submissionId;
        const { code, language, userId, input } = parsed;

        if (!submissionId || typeof code !== "string" || typeof language !== "string") {
            console.error("Malformed job on queue, skipping:", parsed);
            continue;
        }

        console.log(`Processing submission ${submissionId} for user ${userId}`);

        const { output, status, executionTimeMs, memoryKb } = await runSubmission(
            language,
            code,
            typeof input === "string" ? input : undefined
        );

        await prisma.submission.update({
            where: { id: submissionId },
            data: { output, status, executionTimeMs, memoryKb },
        });

        console.log(`Submission ${submissionId} completed: ${status}`);
    } catch (error) {
        console.error("Worker error:", error);
        if (submissionId) {
            await markFailed(submissionId, String(error));
        }
    }
}
