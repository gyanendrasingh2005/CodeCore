import path from "path";
import type { CompilerDiagnostic, DiagnosticSeverity } from "./types.ts";

// Matches GCC/G++ diagnostics: file:line:col: severity: message
const GCC_DIAGNOSTIC_RE =
    /^(.+?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.+)$/;

// Matches GNU ld linker diagnostics without a source column.
const LINKER_ERROR_RE = /undefined reference to\s+['`"].+?['`"]|multiple definition of\s+['`"].+?['`"]|ld returned \d+ exit status/i;

// Matches javac diagnostics: Main.java:4: error: ';' expected
const JAVAC_DIAGNOSTIC_RE =
    /^(.+?\.java):(\d+):\s*(error|warning|note):\s*(.+)$/;

function normalizeSeverity(raw: string): DiagnosticSeverity {
    const lower = raw.toLowerCase();
    if (lower.includes("error")) return "error";
    if (lower === "warning") return "warning";
    return "note";
}

/**
 * Parses real compiler output into structured diagnostics without fabricating
 * file paths, line numbers, or column numbers.
 */
export function parseCompilerDiagnostics(
    rawOutput: string,
    language: "cpp" | "java"
): CompilerDiagnostic[] {
    if (!rawOutput.trim()) return [];

    const diagnostics: CompilerDiagnostic[] = [];
    const lines = rawOutput.split(/\r?\n/);

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (language === "cpp") {
            const match = GCC_DIAGNOSTIC_RE.exec(trimmed);
            if (match && match[1] && match[2] && match[4] && match[5]) {
                diagnostics.push({
                    file: path.basename(match[1]),
                    line: Number(match[2]),
                    column: match[3] ? Number(match[3]) : null,
                    severity: normalizeSeverity(match[4]),
                    message: match[5],
                    raw: trimmed,
                });
                continue;
            }

            if (LINKER_ERROR_RE.test(trimmed)) {
                diagnostics.push({
                    file: "linker",
                    line: null,
                    column: null,
                    severity: "error",
                    message: trimmed,
                    raw: trimmed,
                });
            }
            continue;
        }

        const javaMatch = JAVAC_DIAGNOSTIC_RE.exec(trimmed);
        if (javaMatch && javaMatch[1] && javaMatch[2] && javaMatch[3] && javaMatch[4]) {
            diagnostics.push({
                file: path.basename(javaMatch[1]),
                line: Number(javaMatch[2]),
                column: null,
                severity: normalizeSeverity(javaMatch[3]),
                message: javaMatch[4],
                raw: trimmed,
            });
        }
    }

    return diagnostics;
}

export function extractCompilerWarnings(diagnostics: CompilerDiagnostic[]): string | null {
    const warnings = diagnostics
        .filter((d) => d.severity === "warning")
        .map((d) => {
            const loc =
                d.line !== null
                    ? d.column !== null
                        ? `${d.file}:${d.line}:${d.column}`
                        : `${d.file}:${d.line}`
                    : d.file;
            return `${loc}: warning: ${d.message}`;
        });

    return warnings.length > 0 ? warnings.join("\n") : null;
}

/**
 * Standard competitive-programming output checker: normalizes CRLF -> LF,
 * strips trailing spaces/tabs per line, and trims trailing blank lines while
 * preserving meaningful internal whitespace and line differences.
 */
export function normalizeForComparison(text: string): string {
    return text
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => line.replace(/[ \t]+$/g, ""))
        .join("\n")
        .replace(/\n+$/g, "");
}

export function compareOutput(actual: string, expected: string): boolean {
    return normalizeForComparison(actual) === normalizeForComparison(expected);
}
