import { useEffect, useState } from "react";
import { CheckCircle2, Lock, XCircle } from "lucide-react";
import { STATUS_LABELS } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import type { SubmissionRecord, SubmissionStatus } from "@/types/submission";

type ResultTab =
  | "output"
  | "compile"
  | "runtime"
  | "tests"
  | "metrics"
  | "warnings";

const RUNTIME_STATUSES = new Set<SubmissionStatus>([
  "runtime_error",
  "non_zero_exit",
  "time_limit_exceeded",
  "memory_limit_exceeded",
  "output_limit_exceeded",
  "failure",
]);

function formatMs(value: number | null | undefined): string {
  return typeof value === "number" ? `${value} ms` : "—";
}

function formatMemory(kb: number | null | undefined): string {
  return typeof kb === "number" ? `${(kb / 1024).toFixed(1)} MB` : "—";
}

function pickDefaultTab(sub: SubmissionRecord | null): ResultTab {
  if (!sub) return "output";
  if (sub.status === "compile_error") return "compile";
  if (sub.status === "wrong_answer" || (sub.testResults && sub.testResults.length > 0)) {
    return "tests";
  }
  if (RUNTIME_STATUSES.has(sub.status)) return "runtime";
  return "output";
}

export function ResultPanel({
  status,
  submission,
  errorMessage,
  isProcessing,
}: {
  status: SubmissionStatus;
  submission: SubmissionRecord | null;
  errorMessage: string;
  isProcessing: boolean;
}) {
  const [activeTab, setActiveTab] = useState<ResultTab>("output");

  useEffect(() => {
    setActiveTab(pickDefaultTab(submission));
  }, [submission?.id, submission?.status]);

  const diagnostics = Array.isArray(submission?.diagnostics) ? submission.diagnostics : [];
  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");
  const testResults = Array.isArray(submission?.testResults) ? submission.testResults : [];

  const tabs: { id: ResultTab; label: string; count?: number }[] = [
    { id: "output", label: "Output" },
    { id: "compile", label: "Compile Errors", count: errors.length || undefined },
    { id: "runtime", label: "Runtime Errors" },
    { id: "tests", label: "Test Cases", count: testResults.length || undefined },
    { id: "metrics", label: "Metrics" },
    { id: "warnings", label: "Warnings", count: warnings.length || undefined },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-card/60 px-3 py-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              activeTab === tab.id
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none text-foreground">
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-auto p-4">
        {errorMessage ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
            {errorMessage}
          </div>
        ) : isProcessing ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Compiling and running your code…
          </div>
        ) : !submission ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
            Output, diagnostics, warnings, and metrics will appear here after you run your code.
          </div>
        ) : activeTab === "output" ? (
          <OutputTab submission={submission} status={status} />
        ) : activeTab === "compile" ? (
          <CompileTab submission={submission} errors={errors} />
        ) : activeTab === "runtime" ? (
          <RuntimeTab submission={submission} status={status} />
        ) : activeTab === "tests" ? (
          <TestsTab submission={submission} />
        ) : activeTab === "metrics" ? (
          <MetricsTab submission={submission} status={status} />
        ) : (
          <WarningsTab submission={submission} warnings={warnings} />
        )}
      </div>
    </div>
  );
}

function OutputTab({
  submission,
  status,
}: {
  submission: SubmissionRecord;
  status: SubmissionStatus;
}) {
  const stdout = submission.stdout ?? "";
  const stderr = submission.stderr ?? "";

  if (stdout && stderr) {
    return (
      <div className="space-y-4">
        {status !== "success" && (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs font-medium text-warning">
            {submission.verdict || STATUS_LABELS[status]}
          </div>
        )}
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            stdout
          </p>
          <pre className="whitespace-pre-wrap font-mono text-sm text-foreground">{stdout}</pre>
        </div>
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-destructive">
            stderr
          </p>
          <pre className="whitespace-pre-wrap font-mono text-sm text-destructive">{stderr}</pre>
        </div>
      </div>
    );
  }

  return (
    <pre className="whitespace-pre-wrap font-mono text-sm text-foreground">
      {submission.output || "(no output)"}
    </pre>
  );
}

function CompileTab({
  submission,
  errors,
}: {
  submission: SubmissionRecord;
  errors: NonNullable<SubmissionRecord["diagnostics"]>;
}) {
  if (submission.status !== "compile_error" && errors.length === 0) {
    return (
      <div className="text-sm text-muted-foreground">
        {submission.compileTimeMs !== null
          ? `Compilation succeeded in ${submission.compileTimeMs} ms (exit code ${submission.compileExitCode ?? 0}).`
          : "No separate compilation phase for this language."}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        Compilation: <span className="font-medium text-destructive">Failed</span>
        {submission.compileTimeMs !== null && ` • Compile Time: ${submission.compileTimeMs} ms`}
        {submission.compileExitCode !== null && ` • Exit Code: ${submission.compileExitCode}`}
      </div>
      {errors.length > 0 && (
        <div className="space-y-2">
          {errors.map((err, idx) => (
            <div
              key={`${err.file}-${err.line}-${idx}`}
              className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 font-mono text-xs"
            >
              <div className="mb-1 font-semibold text-destructive">
                {err.file}
                {err.line !== null ? `:${err.line}` : ""}
                {err.column !== null ? `:${err.column}` : ""}
              </div>
              <div className="text-foreground">{err.message}</div>
            </div>
          ))}
        </div>
      )}
      {(submission.compilerOutput || submission.output) && (
        <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">
          {submission.compilerOutput || submission.output}
        </pre>
      )}
    </div>
  );
}

function RuntimeTab({
  submission,
  status,
}: {
  submission: SubmissionRecord;
  status: SubmissionStatus;
}) {
  if (!RUNTIME_STATUSES.has(status)) {
    return (
      <div className="text-sm text-muted-foreground">
        No runtime errors detected.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs sm:grid-cols-4">
        <div>
          <span className="text-muted-foreground">Status</span>
          <p className="font-semibold text-destructive">
            {submission.verdict || STATUS_LABELS[status]}
          </p>
        </div>
        <div>
          <span className="text-muted-foreground">Execution Time</span>
          <p className="font-semibold">{formatMs(submission.executionTimeMs)}</p>
        </div>
        <div>
          <span className="text-muted-foreground">Exit Code</span>
          <p className="font-semibold">{submission.exitCode ?? "—"}</p>
        </div>
        <div>
          <span className="text-muted-foreground">Signal</span>
          <p className="font-semibold">{submission.signal ?? "—"}</p>
        </div>
      </div>
      <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs text-foreground">
        {submission.output || submission.stderr || "(no runtime diagnostics)"}
      </pre>
    </div>
  );
}

function TestsTab({ submission }: { submission: SubmissionRecord }) {
  const results = submission.testResults;
  if (!results || results.length === 0) {
    return (
      <div className="text-sm text-muted-foreground">
        No expected output or test cases were provided for this run. Enter an Expected Output
        above (or send `testCases` via the API) to check logical correctness.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
        <span className="font-medium">
          Verdict: {submission.verdict || STATUS_LABELS[submission.status]}
        </span>
        <span className="font-mono">
          Passed: {submission.passedTests ?? 0} / {submission.totalTests ?? results.length}
        </span>
      </div>

      {results.map((tc) => (
        <div
          key={tc.index}
          className={cn(
            "rounded-lg border p-3 text-xs",
            tc.passed
              ? "border-success/30 bg-success/5"
              : "border-destructive/30 bg-destructive/5"
          )}
        >
          <div className="mb-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold">
              {tc.passed ? (
                <CheckCircle2 className="size-3.5 text-success" />
              ) : (
                <XCircle className="size-3.5 text-destructive" />
              )}
              Test Case {tc.index}: {tc.passed ? "Passed" : STATUS_LABELS[tc.status]}
            </span>
            <span className="font-mono text-muted-foreground">
              {formatMs(tc.executionTimeMs)} • {formatMemory(tc.memoryKb)}
            </span>
          </div>

          {tc.isHidden ? (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <Lock className="size-3" /> Hidden test case details are protected.
            </p>
          ) : (
            <div className="grid gap-2 font-mono sm:grid-cols-3">
              <div>
                <p className="text-[10px] uppercase text-muted-foreground">Input</p>
                <pre className="whitespace-pre-wrap rounded bg-background/60 p-1.5">
                  {tc.input || "(empty)"}
                </pre>
              </div>
              <div>
                <p className="text-[10px] uppercase text-muted-foreground">Expected</p>
                <pre className="whitespace-pre-wrap rounded bg-background/60 p-1.5">
                  {tc.expectedOutput}
                </pre>
              </div>
              <div>
                <p className="text-[10px] uppercase text-muted-foreground">Actual</p>
                <pre className="whitespace-pre-wrap rounded bg-background/60 p-1.5">
                  {tc.actualOutput || "(empty)"}
                </pre>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function MetricsTab({
  submission,
  status,
}: {
  submission: SubmissionRecord;
  status: SubmissionStatus;
}) {
  const rows: [string, string][] = [
    ["Verdict", submission.verdict || STATUS_LABELS[status]],
    ["Compile Time", formatMs(submission.compileTimeMs)],
    ["Execution Time", formatMs(submission.executionTimeMs)],
    ["Queue Wait Time", formatMs(submission.queueWaitMs)],
    ["Peak Memory", formatMemory(submission.memoryKb)],
    ["Time Limit", formatMs(submission.timeLimitMs)],
    [
      "Memory Limit",
      submission.memoryLimitMb !== null ? `${submission.memoryLimitMb} MB` : "—",
    ],
    ["Exit Code", submission.exitCode !== null ? String(submission.exitCode) : "—"],
    ["Signal", submission.signal ?? "—"],
    [
      "Test Cases",
      submission.totalTests !== null
        ? `${submission.passedTests ?? 0} / ${submission.totalTests}`
        : "—",
    ],
    ["Sanitizers (ASan/UBSan)", submission.sanitizerEnabled ? "Enabled" : "Off"],
  ];

  return (
    <table className="w-full text-left text-xs">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label} className="border-b border-border/60">
            <th className="py-2 pr-4 font-medium text-muted-foreground">{label}</th>
            <td className="py-2 font-mono text-foreground">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WarningsTab({
  submission,
  warnings,
}: {
  submission: SubmissionRecord;
  warnings: NonNullable<SubmissionRecord["diagnostics"]>;
}) {
  if (warnings.length === 0 && !submission.compilerWarnings) {
    return (
      <div className="text-sm text-muted-foreground">
        No compiler warnings reported.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {warnings.map((w, idx) => (
        <div
          key={`${w.file}-${w.line}-${idx}`}
          className="rounded-lg border border-warning/40 bg-warning/10 p-3 font-mono text-xs"
        >
          <div className="mb-1 font-semibold text-warning">
            {w.file}
            {w.line !== null ? `:${w.line}` : ""}
            {w.column !== null ? `:${w.column}` : ""}
          </div>
          <div className="text-foreground">{w.message}</div>
        </div>
      ))}
    </div>
  );
}
