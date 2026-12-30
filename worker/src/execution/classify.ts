import type { ExecutionLimits, RunResult, SubmissionStatus } from "./types.ts";

const SIGNAL_DESCRIPTIONS: Partial<Record<NodeJS.Signals, string>> = {
    SIGFPE: "Division by zero or arithmetic error detected.",
    SIGSEGV: "Segmentation fault (invalid memory access).",
    SIGABRT: "Program aborted abnormally.",
    SIGILL: "Illegal instruction executed.",
    SIGBUS: "Bus error (invalid or misaligned memory access).",
    SIGKILL: "Process was forcibly killed (possibly out of memory).",
    SIGXFSZ: "Output size limit exceeded.",
    SIGPIPE: "Broken pipe.",
};

const SYNTAX_ERROR_PATTERNS: RegExp[] = [/SyntaxError/i, /IndentationError/i];

const INTERPRETED_RUNTIME_ERROR_PATTERNS: RegExp[] = [
    /Traceback \(most recent call last\)/i,
    /Error:/i,
];

const JAVA_RUNTIME_ERROR_PATTERNS: RegExp[] = [
    /Exception in thread/i,
    /java\.lang\.[A-Za-z]*Error/i,
    /java\.lang\.[A-Za-z]*Exception/i,
];

const SANITIZER_ERROR_PATTERNS: RegExp[] = [
    /AddressSanitizer/i,
    /UndefinedBehaviorSanitizer/i,
    /SUMMARY: (AddressSanitizer|UndefinedBehaviorSanitizer)/i,
    /:\s*runtime error:/i,
];

const VERDICT_LABELS: Record<SubmissionStatus, string> = {
    success: "Success",
    wrong_answer: "Wrong Answer",
    compile_error: "Compilation Error",
    runtime_error: "Runtime Error",
    time_limit_exceeded: "Time Limit Exceeded",
    memory_limit_exceeded: "Memory Limit Exceeded",
    output_limit_exceeded: "Output Limit Exceeded",
    non_zero_exit: "Non-zero Exit",
    failure: "Internal Execution Error",
};

export function statusToVerdict(
    status: SubmissionStatus,
    hasTestCases: boolean
): string {
    if (status === "success" && hasTestCases) return "Accepted";
    return VERDICT_LABELS[status];
}

export function formatSignalMessage(signal: NodeJS.Signals): string {
    const description = SIGNAL_DESCRIPTIONS[signal];
    if (description) {
        return `Runtime Error: ${description} (Terminated by signal ${signal})`;
    }
    return `Runtime Error: Process terminated abnormally by signal ${signal}.`;
}

export function formatFailureOutput(
    run: RunResult,
    status: SubmissionStatus,
    limits: ExecutionLimits
): string {
    const existing = run.output.trimEnd();
    let diagnostic: string;

    switch (status) {
        case "time_limit_exceeded":
            diagnostic = `Time Limit Exceeded: Execution exceeded ${limits.timeoutMs} ms and was terminated.`;
            break;
        case "memory_limit_exceeded": {
            const usedMb =
                run.peakMemoryKb !== null
                    ? ` (peak ${(run.peakMemoryKb / 1024).toFixed(1)} MB)`
                    : "";
            diagnostic = `Memory Limit Exceeded: Process exceeded ${limits.memoryLimitMb} MB${usedMb} and was terminated.`;
            break;
        }
        case "output_limit_exceeded":
            diagnostic = `Output Limit Exceeded: Output exceeded ${limits.maxOutputLength} bytes and the process was terminated.`;
            break;
        case "non_zero_exit":
            diagnostic = `Non-zero Exit: Process exited with exit code ${run.exitCode}.`;
            break;
        case "failure":
            diagnostic = run.spawnError
                ? `Internal Execution Error: Failed to execute program (${run.spawnError}).`
                : "Internal Execution Error: Unexpected failure during execution.";
            break;
        case "runtime_error":
        default:
            if (run.spawnError) {
                diagnostic = `Runtime Error: Failed to execute program (${run.spawnError}).`;
            } else if (run.signal) {
                diagnostic = formatSignalMessage(run.signal);
            } else if (run.exitCode !== null && run.exitCode !== 0) {
                diagnostic = `Runtime Error: Process exited with non-zero exit code ${run.exitCode}.`;
            } else {
                diagnostic = "Runtime Error: Program terminated abnormally.";
            }
            break;
    }

    if (!existing) {
        return diagnostic;
    }

    if (
        status === "runtime_error" &&
        !run.signal &&
        !run.spawnError &&
        run.stderr.trim().length > 0
    ) {
        return `${existing}\n\n(Exit code: ${run.exitCode})`;
    }

    return `${existing}\n\n${diagnostic}`;
}

export function formatCompileFailure(compile: RunResult): string {
    if (compile.output.trim().length > 0) {
        if (compile.signal) {
            return `${compile.output.trimEnd()}\n\nCompilation terminated by signal ${compile.signal}.`;
        }
        return compile.output;
    }
    if (compile.spawnError) {
        return `Compilation Error: Compiler could not be started (${compile.spawnError}).`;
    }
    if (compile.signal) {
        return `Compilation Error: Compiler terminated by signal ${compile.signal}.`;
    }
    return `Compilation Error: Compiler exited with code ${compile.exitCode}.`;
}

export function classifyInterpretedRun(run: RunResult): SubmissionStatus {
    if (run.timedOut) return "time_limit_exceeded";
    if (run.memoryLimitExceeded) return "memory_limit_exceeded";
    if (run.outputLimitExceeded) return "output_limit_exceeded";
    if (run.spawnError) return "failure";
    if (run.signal) return "runtime_error";
    if (run.exitCode === 0) return "success";

    const diagnosticSource = run.stderr || run.output;
    if (SYNTAX_ERROR_PATTERNS.some((p) => p.test(diagnosticSource))) {
        return "compile_error";
    }
    if (
        run.stderr.trim().length > 0 &&
        INTERPRETED_RUNTIME_ERROR_PATTERNS.some((p) => p.test(run.stderr))
    ) {
        return "runtime_error";
    }
    return "non_zero_exit";
}

export function classifyCompiledRun(
    run: RunResult,
    language: "cpp" | "java" = "cpp",
    sanitizerEnabled = false
): SubmissionStatus {
    if (run.timedOut) return "time_limit_exceeded";
    if (run.memoryLimitExceeded) return "memory_limit_exceeded";
    if (run.outputLimitExceeded) return "output_limit_exceeded";
    if (run.spawnError) return "failure";
    if (run.signal) return "runtime_error";
    if (run.exitCode === 0) return "success";

    if (
        language === "cpp" &&
        sanitizerEnabled &&
        SANITIZER_ERROR_PATTERNS.some((p) => p.test(run.stderr))
    ) {
        return "runtime_error";
    }

    if (
        language === "java" &&
        JAVA_RUNTIME_ERROR_PATTERNS.some((p) => p.test(run.stderr))
    ) {
        return "runtime_error";
    }

    return "non_zero_exit";
}
