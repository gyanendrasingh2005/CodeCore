import { afterAll, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import {
    classifyCompiledRun,
    classifyInterpretedRun,
    compareOutput,
    extractCompilerWarnings,
    formatFailureOutput,
    formatSignalMessage,
    parseCompilerDiagnostics,
    runSubmission,
    type RunResult,
} from "./execution.ts";

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codecore-exec-tests-"));
// When running inside Docker as root with /app/code mode 0711, runner must be
// able to traverse into tempRoot to reach its owned job-* directory.
try {
    fs.chmodSync(tempRoot, 0o711);
} catch {
    // Ignore on Windows.
}

afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const DEFAULT_LIMITS = {
    timeoutMs: 10_000,
    memoryLimitMb: 256,
    maxOutputLength: 50_000,
};

function makeRunResult(overrides: Partial<RunResult> = {}): RunResult {
    return {
        output: "",
        stdout: "",
        stderr: "",
        exitCode: 0,
        signal: null,
        spawnError: null,
        timedOut: false,
        memoryLimitExceeded: false,
        outputLimitExceeded: false,
        durationMs: 10,
        peakMemoryKb: null,
        ...overrides,
    };
}

describe("error formatting & classification helpers", () => {
    test("formats SIGFPE as division by zero / arithmetic error", () => {
        const msg = formatSignalMessage("SIGFPE");
        expect(msg).toContain("Runtime Error:");
        expect(msg).toContain("Division by zero");
        expect(msg).toContain("SIGFPE");
    });

    test("formats SIGSEGV and SIGABRT clearly", () => {
        expect(formatSignalMessage("SIGSEGV")).toContain("Segmentation fault");
        expect(formatSignalMessage("SIGABRT")).toContain("aborted abnormally");
    });

    test("formats unknown signal safely", () => {
        expect(formatSignalMessage("SIGTERM")).toContain("SIGTERM");
    });

    test("formatFailureOutput preserves partial output when killed by signal", () => {
        const msg = formatFailureOutput(
            makeRunResult({
                output: "before crash\n",
                stdout: "before crash\n",
                exitCode: null,
                signal: "SIGFPE",
            }),
            "runtime_error",
            DEFAULT_LIMITS
        );
        expect(msg).toContain("before crash");
        expect(msg).toContain("SIGFPE");
    });

    test("formatFailureOutput formats non_zero_exit cleanly", () => {
        const msg = formatFailureOutput(
            makeRunResult({ exitCode: 42 }),
            "non_zero_exit",
            DEFAULT_LIMITS
        );
        expect(msg).toBe("Non-zero Exit: Process exited with exit code 42.");
    });

    test("classifyInterpretedRun checks stderr so stdout SyntaxError text is not misclassified", () => {
        const run = makeRunResult({
            output: "SyntaxError in user data",
            stdout: "SyntaxError in user data",
            stderr: "ValueError: bad input",
            exitCode: 1,
        });
        expect(classifyInterpretedRun(run)).toBe("runtime_error");
    });

    test("classifyInterpretedRun detects real Python/JS syntax errors on stderr", () => {
        const run = makeRunResult({
            output: "SyntaxError: invalid syntax",
            stderr: "SyntaxError: invalid syntax",
            exitCode: 1,
        });
        expect(classifyInterpretedRun(run)).toBe("compile_error");
    });

    test("classifyInterpretedRun distinguishes non_zero_exit from runtime_error", () => {
        const cleanExit = makeRunResult({ exitCode: 3 });
        expect(classifyInterpretedRun(cleanExit)).toBe("non_zero_exit");
    });

    test("classifyCompiledRun distinguishes all limit and exit statuses", () => {
        expect(classifyCompiledRun(makeRunResult({ exitCode: 0 }))).toBe("success");
        expect(
            classifyCompiledRun(makeRunResult({ exitCode: null, signal: "SIGFPE" }))
        ).toBe("runtime_error");
        expect(classifyCompiledRun(makeRunResult({ exitCode: 42 }))).toBe(
            "non_zero_exit"
        );
        expect(classifyCompiledRun(makeRunResult({ timedOut: true }))).toBe(
            "time_limit_exceeded"
        );
        expect(
            classifyCompiledRun(makeRunResult({ memoryLimitExceeded: true }))
        ).toBe("memory_limit_exceeded");
        expect(
            classifyCompiledRun(makeRunResult({ outputLimitExceeded: true }))
        ).toBe("output_limit_exceeded");
        expect(classifyCompiledRun(makeRunResult({ spawnError: "ENOENT" }))).toBe(
            "failure"
        );
        expect(
            classifyCompiledRun(
                makeRunResult({
                    exitCode: 1,
                    stderr: 'Exception in thread "main" java.lang.ArithmeticException: / by zero',
                }),
                "java"
            )
        ).toBe("runtime_error");
    });
});

describe("runSubmission integration & sandbox tests", () => {
    test("C++ normal output succeeds with stdin", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
#include <string>
using namespace std;
int main() {
    string s;
    cin >> s;
    cout << "hello " << s << endl;
    return 0;
}`,
            "world",
            tempRoot
        );
        expect(result.status).toBe("success");
        expect(result.stdout.trim()).toBe("hello world");
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.signal).toBeNull();
    });

    test("C++ separates stdout and stderr cleanly", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
int main() {
    std::cout << "OUT_MSG" << std::endl;
    std::cerr << "ERR_MSG" << std::endl;
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("success");
        expect(result.stdout.trim()).toBe("OUT_MSG");
        expect(result.stderr.trim()).toBe("ERR_MSG");
    });

    test("C++ NUL byte output is stripped safely for PostgreSQL TEXT persistence", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <cstdio>
int main() {
    putchar(65);
    putchar(0);
    putchar(66);
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("success");
        expect(result.stdout).toBe("AB");
        expect(result.stdout.includes("\0")).toBe(false);
        expect(result.output.includes("\0")).toBe(false);
    });

    test("C++ compilation error returns compile_error without metrics", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
int main() { std::cout << missing_var << std::endl; }`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("compile_error");
        expect(result.stderr.length).toBeGreaterThan(0);
        expect(result.executionTimeMs).toBeNull();
        expect(result.memoryKb).toBeNull();
    });

    test("C++ division by zero (10 / 0) returns runtime_error with clear diagnostic", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
using namespace std;
int main() {
    cout << 10 / 0 << endl;
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("runtime_error");
        expect(result.output).toContain("Runtime Error:");
        if (process.platform !== "win32") {
            expect(result.signal).toBe("SIGFPE");
            expect(result.output).toContain("Division by zero");
        }
    });

    test("C++ segmentation fault (SIGSEGV) returns runtime_error", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <csignal>
int main() {
    raise(SIGSEGV);
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("runtime_error");
        if (process.platform !== "win32") {
            expect(result.signal).toBe("SIGSEGV");
            expect(result.output).toContain("Segmentation fault");
        }
    });

    test("C++ partial stdout before abort() is preserved alongside diagnostic", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
#include <cstdlib>
using namespace std;
int main() {
    cout << "before abort" << endl;
    cout.flush();
    abort();
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("runtime_error");
        expect(result.stdout).toContain("before abort");
        expect(result.output).toContain("Runtime Error:");
    });

    test("C++ non-zero exit code returns non_zero_exit", async () => {
        const result = await runSubmission(
            "cpp",
            `int main() { return 42; }`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("non_zero_exit");
        expect(result.exitCode).toBe(42);
        expect(result.output).toContain("Non-zero Exit:");
        expect(result.output).toContain("42");
    });

    test("C++ infinite loop triggers time_limit_exceeded", async () => {
        const result = await runSubmission(
            "cpp",
            `int main() { volatile int x = 0; while (true) { x++; } return 0; }`,
            undefined,
            tempRoot,
            { timeoutMs: 800 }
        );
        expect(result.status).toBe("time_limit_exceeded");
        expect(result.output).toContain("Time Limit Exceeded:");
    });

    test("C++ excessive memory allocation triggers memory_limit_exceeded", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <vector>
#include <iostream>
int main() {
    const size_t N = 160ULL * 1024 * 1024;
    std::vector<char> v(N, 1);
    std::cout << v.size() << std::endl;
    return 0;
}`,
            undefined,
            tempRoot,
            { memoryLimitMb: 128 }
        );
        expect(result.status).toBe("memory_limit_exceeded");
        expect(result.output).toContain("Memory Limit Exceeded:");
    });

    test("C++ excessive output triggers output_limit_exceeded", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
#include <string>
int main() {
    std::string line(100, 'A');
    for (int i = 0; i < 2000; i++) std::cout << line << '\\n';
    return 0;
}`,
            undefined,
            tempRoot,
            { maxOutputLength: 50_000 }
        );
        expect(result.status).toBe("output_limit_exceeded");
        expect(result.output).toContain("Output Limit Exceeded:");
    });

    test("Python division by zero reports ZeroDivisionError as runtime_error", async () => {
        const result = await runSubmission(
            "python",
            `print(10 / 0)`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("runtime_error");
        expect(result.stderr).toContain("ZeroDivisionError");
    });

    test("Python sys.exit(7) reports non_zero_exit", async () => {
        const result = await runSubmission(
            "python",
            `import sys\nsys.exit(7)`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("non_zero_exit");
        expect(result.exitCode).toBe(7);
    });

    test("Python syntax error reports compile_error", async () => {
        const result = await runSubmission(
            "python",
            `def broken(:\n    pass`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("compile_error");
        expect(result.stderr).toContain("SyntaxError");
    });

    test("unsupported language returns failure cleanly", async () => {
        const result = await runSubmission("ruby", `puts 1`, undefined, tempRoot);
        expect(result.status).toBe("failure");
        expect(result.output).toContain("Unsupported language");
    });

    test("no per-job temp directories remain after runs", () => {
        expect(fs.readdirSync(tempRoot)).toEqual([]);
    });
});

describe("compiler diagnostics, warnings, and test-case grading", () => {
    test("parseCompilerDiagnostics extracts GCC file, line, column, severity, and linker errors", () => {
        const sample = [
            "/app/code/job-123/main.cpp:5:12: error: expected ';' before 'return'",
            "/app/code/job-123/main.cpp:4:9: warning: unused variable 'x' [-Wunused-variable]",
            "/usr/bin/ld: undefined reference to `main'",
        ].join("\n");

        const parsed = parseCompilerDiagnostics(sample, "cpp");
        expect(parsed.length).toBe(3);
        expect(parsed[0]).toMatchObject({
            file: "main.cpp",
            line: 5,
            column: 12,
            severity: "error",
        });
        expect(parsed[1]).toMatchObject({
            file: "main.cpp",
            line: 4,
            column: 9,
            severity: "warning",
        });
        expect(parsed[2]).toMatchObject({
            file: "linker",
            line: null,
            column: null,
            severity: "error",
        });
        expect(extractCompilerWarnings(parsed)).toContain("unused variable");
    });

    test("compareOutput normalizes CRLF and trailing whitespace without ignoring internal differences", () => {
        expect(compareOutput("1 2  \r\n3\n\n", "1 2\n3")).toBe(true);
        expect(compareOutput("1  2", "1 2")).toBe(false);
    });

    test("C++ missing semicolon reports structured diagnostic and compileTimeMs", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
using namespace std;
int main() {
    cout << "Hello"
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("compile_error");
        expect(result.verdict).toBe("Compilation Error");
        expect(typeof result.compileTimeMs).toBe("number");
        expect(result.executionTimeMs).toBeNull();
        expect(result.diagnostics.some((d) => d.severity === "error" && d.line !== null)).toBe(true);
    });

    test("C++ warnings (-Wall -Wextra) are separated from errors on successful compile", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
int main() {
    int unused_var = 123;
    std::cout << "ok" << std::endl;
    return 0;
}`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("success");
        expect(result.verdict).toBe("Success");
        expect(typeof result.compileTimeMs).toBe("number");
        expect(result.compilerWarnings).toContain("unused_var");
        expect(result.diagnostics.some((d) => d.severity === "warning")).toBe(true);
    });

    test("C++ SIGSEGV maps conventional POSIX exit code 139 on Linux", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <csignal>
int main() { raise(SIGSEGV); return 0; }`,
            undefined,
            tempRoot
        );
        expect(result.status).toBe("runtime_error");
        expect(result.verdict).toBe("Runtime Error");
        if (process.platform !== "win32") {
            expect(result.signal).toBe("SIGSEGV");
            expect(result.exitCode).toBe(139);
        }
    });

    test("multiple test cases return Accepted when all pass", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
int main() { int a, b; std::cin >> a >> b; std::cout << a + b << std::endl; return 0; }`,
            undefined,
            tempRoot,
            {
                testCases: [
                    { input: "2 3", expectedOutput: "5", isHidden: false },
                    { input: "10 20", expectedOutput: "30", isHidden: true },
                ],
            }
        );
        expect(result.status).toBe("success");
        expect(result.verdict).toBe("Accepted");
        expect(result.passedTests).toBe(2);
        expect(result.totalTests).toBe(2);
        expect(result.testResults?.[0]?.actualOutput?.trim()).toBe("5");
        expect(result.testResults?.[1]?.input).toBeUndefined();
        expect(result.testResults?.[1]?.expectedOutput).toBeUndefined();
        expect(result.testResults?.[1]?.actualOutput).toBeUndefined();
    });

    test("multiple test cases return Wrong Answer and protect hidden test data", async () => {
        const result = await runSubmission(
            "cpp",
            `#include <iostream>
int main() { int a, b; std::cin >> a >> b; std::cout << (a == 10 ? 999 : a + b) << std::endl; return 0; }`,
            undefined,
            tempRoot,
            {
                testCases: [
                    { input: "2 3", expectedOutput: "5", isHidden: false },
                    { input: "10 20", expectedOutput: "30", isHidden: true },
                ],
            }
        );
        expect(result.status).toBe("wrong_answer");
        expect(result.verdict).toBe("Wrong Answer");
        expect(result.passedTests).toBe(1);
        expect(result.totalTests).toBe(2);
        expect(result.testResults?.[1]?.passed).toBe(false);
        expect(result.testResults?.[1]?.input).toBeUndefined();
        expect(result.testResults?.[1]?.expectedOutput).toBeUndefined();
        expect(result.testResults?.[1]?.actualOutput).toBeUndefined();
    });
});

describe("standard input handling & optional strict input mode", () => {
    const oneInt = `#include <iostream>
using namespace std;
int main() {
    int n = -1;
    cin >> n;
    cout << n << endl;
    return 0;
}`;
    const twoInt = `#include <iostream>
using namespace std;
int main() {
    int a = -1, b = -1;
    cin >> a >> b;
    cout << a << " " << b << endl;
    return 0;
}`;

    test("single value 10 outputs 10 in both normal and strict modes", async () => {
        const normal = await runSubmission("cpp", oneInt, "10", tempRoot);
        const strict = await runSubmission("cpp", oneInt, "10", tempRoot, { strictInput: true });
        expect(normal.stdout.trim()).toBe("10");
        expect(strict.stdout.trim()).toBe("10");
        expect(strict.verdict).toBe("Success");
        expect(strict.stderr).toBe("");
    });

    test("extra input 10 15 outputs 10 when strictInput is explicitly disabled", async () => {
        const result = await runSubmission("cpp", oneInt, "10 15", tempRoot, { strictInput: false });
        expect(result.status).toBe("success");
        expect(result.verdict).toBe("Success");
        expect(result.stdout.trim()).toBe("10");
        expect(result.stderr).toBe("");
    });

    test("extra input 10 15 is detected automatically by default without modifying stdout", async () => {
        const result = await runSubmission("cpp", oneInt, "10 15", tempRoot);
        expect(result.status).toBe("success");
        expect(result.verdict).toBe("Unused Input Detected");
        expect(result.stdout.trim()).toBe("10");
        expect(result.stderr).toContain('Unused input detected: "15"');
    });

    test("two variables read 10 15 cleanly in strict mode", async () => {
        const result = await runSubmission("cpp", twoInt, "10 15", tempRoot, { strictInput: true });
        expect(result.stdout.trim()).toBe("10 15");
        expect(result.verdict).toBe("Success");
        expect(result.stderr).toBe("");
    });

    test("trailing whitespace after 10 is NOT flagged in strict mode", async () => {
        const result = await runSubmission("cpp", oneInt, "10   \n\t  ", tempRoot, { strictInput: true });
        expect(result.stdout.trim()).toBe("10");
        expect(result.verdict).toBe("Success");
        expect(result.stderr).toBe("");
    });

    test("empty input triggers EOF note in strict mode and does not hang", async () => {
        const result = await runSubmission("cpp", oneInt, "", tempRoot, { strictInput: true });
        expect(result.status).toBe("success");
        expect(result.stdout.trim()).toBe("-1");
        expect(result.stderr).toContain("EOF");
    });

    test("non-numeric input abc reports parsing failure in strict mode", async () => {
        const result = await runSubmission("cpp", oneInt, "abc", tempRoot, { strictInput: true });
        expect(result.verdict).toBe("Input Parsing Failed");
        expect(result.stderr).toContain("Input parsing failed");
        expect(result.stderr).toContain("abc");
    });

    test("sequential runs 10 then 20 never leak stale input", async () => {
        const r1 = await runSubmission("cpp", oneInt, "10", tempRoot, { strictInput: true });
        const r2 = await runSubmission("cpp", oneInt, "20", tempRoot, { strictInput: true });
        expect(r1.stdout.trim()).toBe("10");
        expect(r2.stdout.trim()).toBe("20");
        expect(r1.stderr).toBe("");
        expect(r2.stderr).toBe("");
    });

    test("sync_with_stdio(false) is still inspected accurately in strict mode", async () => {
        const fastIo = `#include <iostream>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n = 0;
    cin >> n;
    cout << n << "\\n";
    return 0;
}`;
        const result = await runSubmission("cpp", fastIo, "10 15", tempRoot, { strictInput: true });
        expect(result.stdout.trim()).toBe("10");
        expect(result.verdict).toBe("Unused Input Detected");
        expect(result.stderr).toContain('Unused input detected: "15"');
    });
});
