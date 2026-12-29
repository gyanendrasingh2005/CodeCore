export type SubmissionStatus =
    | "success"
    | "compile_error"
    | "runtime_error"
    | "time_limit_exceeded"
    | "memory_limit_exceeded"
    | "output_limit_exceeded"
    | "non_zero_exit"
    | "failure";

export interface ExecutionLimits {
    timeoutMs: number;
    memoryLimitMb: number;
    maxOutputLength: number;
}

export interface RunOptions {
    /** Custom stdin to feed the process, mirroring a "Custom Input" box. */
    input?: string;
    /** Override the default wall-clock timeout (ms) for this invocation. */
    timeoutMs?: number;
    /** Override the default RSS memory limit (MB) for this invocation. */
    memoryLimitMb?: number;
    /** Override the maximum combined stdout+stderr length (bytes/chars). */
    maxOutputLength?: number;
    /** Working directory for the spawned process (defaults to process.cwd()). */
    cwd?: string;
    /** Run as unprivileged runner user when running as root on POSIX. */
    dropPrivileges?: boolean;
}

export interface RunResult {
    output: string;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    spawnError: string | null;
    timedOut: boolean;
    memoryLimitExceeded: boolean;
    outputLimitExceeded: boolean;
    durationMs: number;
    peakMemoryKb: number | null;
}

export interface SubmissionOutcome {
    output: string;
    stdout: string;
    stderr: string;
    status: SubmissionStatus;
    executionTimeMs: number | null;
    memoryKb: number | null;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
}
