export type SubmissionStatus =
    | "success"
    | "wrong_answer"
    | "compile_error"
    | "runtime_error"
    | "time_limit_exceeded"
    | "memory_limit_exceeded"
    | "output_limit_exceeded"
    | "non_zero_exit"
    | "failure";

export type DiagnosticSeverity = "error" | "warning" | "note";

export interface CompilerDiagnostic {
    file: string;
    line: number | null;
    column: number | null;
    severity: DiagnosticSeverity;
    message: string;
    raw: string;
}

export interface TestCaseInput {
    input?: string;
    expectedOutput: string;
    isHidden?: boolean;
}

export interface TestCaseResult {
    index: number;
    passed: boolean;
    status: SubmissionStatus;
    executionTimeMs: number | null;
    memoryKb: number | null;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    isHidden: boolean;
    /** Omitted on hidden test cases so unauthorized users never see them. */
    input?: string;
    expectedOutput?: string;
    actualOutput?: string;
}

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
    /** Extra safe env vars (e.g. ASAN_OPTIONS/UBSAN_OPTIONS for opt-in sanitizers). */
    extraEnv?: Record<string, string>;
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

export interface RunSubmissionOverrides extends Partial<ExecutionLimits> {
    enableSanitizers?: boolean;
    strictInput?: boolean;
    expectedOutput?: string;
    testCases?: TestCaseInput[];
}

export interface SubmissionOutcome {
    output: string;
    stdout: string;
    stderr: string;
    status: SubmissionStatus;
    verdict: string;
    executionTimeMs: number | null;
    memoryKb: number | null;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    compileTimeMs: number | null;
    compileExitCode: number | null;
    timeLimitMs: number;
    memoryLimitMb: number;
    compilerOutput: string | null;
    compilerWarnings: string | null;
    diagnostics: CompilerDiagnostic[];
    testResults: TestCaseResult[] | null;
    passedTests: number | null;
    totalTests: number | null;
    sanitizerEnabled: boolean;
}
