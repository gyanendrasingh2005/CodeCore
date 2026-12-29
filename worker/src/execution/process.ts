import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import fs from "fs";
import { EXECUTION_LIMITS } from "../config.ts";
import { buildSandboxEnv, getRunnerIdentity } from "./sandbox.ts";
import type { RunOptions, RunResult } from "./types.ts";

function appendCapped(current: string, chunk: string, maxLen: number): string {
    if (current.length >= maxLen) return current;
    const next = current + chunk;
    return next.length > maxLen ? next.slice(0, maxLen) : next;
}

/**
 * Spawns a command with sanitized env, optional privilege drop, process-group
 * timeout kill, RSS memory polling (MLE), output size cap (OLE), separate
 * stdout/stderr capture, and UTF-8 NUL-byte stripping for PostgreSQL safety.
 */
export function runProcess(
    command: string,
    args: string[],
    options: RunOptions = {}
): Promise<RunResult> {
    const timeoutMs = options.timeoutMs ?? EXECUTION_LIMITS.defaultTimeoutMs;
    const memoryLimitMb = options.memoryLimitMb ?? EXECUTION_LIMITS.defaultMemoryLimitMb;
    const memoryLimitKb = memoryLimitMb * 1024;
    const maxOutputLength = options.maxOutputLength ?? EXECUTION_LIMITS.defaultMaxOutputLength;

    return new Promise((resolve) => {
        const startedAt = Date.now();
        const canUseProcessGroup = process.platform !== "win32";
        const runner = options.dropPrivileges ? getRunnerIdentity() : null;
        const cwd = options.cwd ?? process.cwd();

        let child: ChildProcessWithoutNullStreams;
        try {
            child = spawn(command, args, {
                cwd,
                env: options.dropPrivileges ? buildSandboxEnv(cwd) : undefined,
                detached: canUseProcessGroup,
                ...(runner ? { uid: runner.uid, gid: runner.gid } : {}),
            });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            resolve({
                output: message,
                stdout: "",
                stderr: message,
                exitCode: null,
                signal: null,
                spawnError: message,
                timedOut: false,
                memoryLimitExceeded: false,
                outputLimitExceeded: false,
                durationMs: Date.now() - startedAt,
                peakMemoryKb: null,
            });
            return;
        }

        let output = "";
        let stdout = "";
        let stderr = "";
        let settled = false;
        let timedOut = false;
        let memoryLimitExceeded = false;
        let outputLimitExceeded = false;
        let spawnError: string | null = null;
        let peakMemoryKb: number | null = null;

        function killChild() {
            try {
                if (canUseProcessGroup && typeof child.pid === "number") {
                    process.kill(-child.pid, "SIGKILL");
                } else {
                    child.kill("SIGKILL");
                }
            } catch {
                // Process already exited.
            }
        }

        function sampleMemory() {
            if (typeof child.pid !== "number") return;
            try {
                const status = fs.readFileSync(`/proc/${child.pid}/status`, "utf8");
                const match = /VmRSS:\s*(\d+)\s*kB/.exec(status);
                if (!match) return;
                const rssKb = Number(match[1]);
                if (peakMemoryKb === null || rssKb > peakMemoryKb) {
                    peakMemoryKb = rssKb;
                }
                if (rssKb > memoryLimitKb && !memoryLimitExceeded && !timedOut) {
                    memoryLimitExceeded = true;
                    killChild();
                }
            } catch {
                // /proc unavailable outside Linux or process already exited.
            }
        }

        const timer = setTimeout(() => {
            timedOut = true;
            killChild();
        }, timeoutMs);

        const memoryPoll = setInterval(sampleMemory, EXECUTION_LIMITS.memoryPollIntervalMs);

        const handleData = (stream: "stdout" | "stderr", chunk: Buffer) => {
            // PostgreSQL TEXT columns reject UTF-8 NUL (0x00) bytes with SQLSTATE 22021.
            const text = chunk.toString().replaceAll("\0", "");
            if (stream === "stdout") {
                stdout = appendCapped(stdout, text, maxOutputLength);
            } else {
                stderr = appendCapped(stderr, text, maxOutputLength);
            }

            if (output.length + text.length > maxOutputLength) {
                output = appendCapped(output, text, maxOutputLength);
                if (!outputLimitExceeded && !timedOut && !memoryLimitExceeded) {
                    outputLimitExceeded = true;
                    killChild();
                }
                return;
            }
            output += text;
        };

        child.stdout.on("data", (chunk: Buffer) => handleData("stdout", chunk));
        child.stderr.on("data", (chunk: Buffer) => handleData("stderr", chunk));
        child.stdin.on("error", () => {});

        if (options.input) {
            child.stdin.write(options.input);
        }
        child.stdin.end();

        function finish(exitCode: number | null, signal: NodeJS.Signals | null) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearInterval(memoryPoll);
            if (peakMemoryKb !== null && peakMemoryKb > memoryLimitKb) {
                memoryLimitExceeded = true;
            }
            resolve({
                output,
                stdout,
                stderr,
                exitCode,
                signal,
                spawnError,
                timedOut,
                memoryLimitExceeded,
                outputLimitExceeded,
                durationMs: Date.now() - startedAt,
                peakMemoryKb,
            });
        }

        child.on("error", (error) => {
            spawnError = error.message;
            output = appendCapped(output, error.message, maxOutputLength);
            stderr = appendCapped(stderr, error.message, maxOutputLength);
            finish(null, null);
        });

        child.on("close", (code, signal) => {
            finish(code, signal);
        });
    });
}
