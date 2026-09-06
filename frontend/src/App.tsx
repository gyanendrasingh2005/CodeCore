import { useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  Download,
  Loader2,
  Moon,
  Play,
  RotateCcw,
  Sun,
  Upload,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CodeEditor } from "@/components/CodeEditor";
import { cn } from "@/lib/utils";
import {
  BACKEND_URL,
  DEFAULT_FONT_SIZE,
  DEFAULT_SNIPPETS,
  FILE_EXTENSIONS,
  MAX_FONT_SIZE,
  MAX_INPUT_LENGTH,
  MIN_FONT_SIZE,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  STORAGE_KEYS,
  SUPPORTED_LANGUAGES,
  type Language,
} from "@/lib/config";

// "idle" and "error" are client-side-only states (nothing submitted yet, or
// the request/poll itself failed). The rest mirror the backend's
// SubmissionStatus enum exactly.
type SubmissionStatus =
  | "idle"
  | "processing"
  | "success"
  | "compile_error"
  | "runtime_error"
  | "time_limit_exceeded"
  | "failure"
  | "error";

const STATUS_STYLES: Record<SubmissionStatus, string> = {
  idle: "bg-secondary text-secondary-foreground",
  processing: "bg-warning/20 text-warning",
  success: "bg-success/20 text-success",
  compile_error: "bg-warning/20 text-warning",
  time_limit_exceeded: "bg-warning/20 text-warning",
  runtime_error: "bg-destructive/20 text-destructive",
  failure: "bg-destructive/20 text-destructive",
  error: "bg-destructive/20 text-destructive",
};

const STATUS_LABELS: Record<SubmissionStatus, string> = {
  idle: "Ready",
  processing: "Running…",
  success: "Success",
  compile_error: "Compile Error",
  time_limit_exceeded: "Time Limit Exceeded",
  runtime_error: "Runtime Error",
  failure: "Failed",
  error: "Error",
};

function StatusIcon({ status }: { status: SubmissionStatus }) {
  switch (status) {
    case "success":
      return <CheckCircle2 className="size-3.5" />;
    case "processing":
      return <Loader2 className="size-3.5 animate-spin" />;
    case "compile_error":
      return <AlertTriangle className="size-3.5" />;
    case "time_limit_exceeded":
      return <Clock className="size-3.5" />;
    case "runtime_error":
    case "failure":
    case "error":
      return <XCircle className="size-3.5" />;
    default:
      return null;
  }
}

// --- localStorage helpers -------------------------------------------------
// This is a real deployed app (not a sandboxed preview), so browser storage
// is safe to use here for persisting the user's work across reloads.

function readStorage<T>(key: string, fallback: T, parse: (raw: string) => T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private browsing, quota, etc) — not critical.
  }
}

export function App() {
  const [language, setLanguage] = useState<Language>(() =>
    readStorage(STORAGE_KEYS.language, "cpp" as Language, (raw) =>
      SUPPORTED_LANGUAGES.some((l) => l.value === raw) ? (raw as Language) : "cpp"
    )
  );

  const [codeByLanguage, setCodeByLanguage] = useState<Record<Language, string>>(() =>
    readStorage(STORAGE_KEYS.codeByLanguage, DEFAULT_SNIPPETS, (raw) => ({
      ...DEFAULT_SNIPPETS,
      ...JSON.parse(raw),
    }))
  );

  const [customInput, setCustomInput] = useState(() =>
    readStorage(STORAGE_KEYS.customInput, "", (raw) => raw)
  );

  const [theme, setTheme] = useState<"light" | "dark">(() =>
    readStorage(STORAGE_KEYS.theme, "dark" as const, (raw) => (raw === "light" ? "light" : "dark"))
  );

  const [fontSize, setFontSize] = useState(() =>
    readStorage(STORAGE_KEYS.fontSize, DEFAULT_FONT_SIZE, (raw) => {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, n)) : DEFAULT_FONT_SIZE;
    })
  );

  const [status, setStatus] = useState<SubmissionStatus>("idle");
  const [output, setOutput] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [executionTimeMs, setExecutionTimeMs] = useState<number | null>(null);
  const [memoryKb, setMemoryKb] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Guards against setting state after the component unmounts or after a
  // newer submission has superseded an in-flight poll loop.
  const activeSubmissionId = useRef<string | null>(null);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    writeStorage(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.codeByLanguage, JSON.stringify(codeByLanguage));
  }, [codeByLanguage]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.language, language);
  }, [language]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.customInput, customInput);
  }, [customInput]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.fontSize, String(fontSize));
  }, [fontSize]);

  const code = codeByLanguage[language];

  function updateCode(value: string) {
    setCodeByLanguage((prev) => ({ ...prev, [language]: value }));
  }

  async function pollSubmission(submissionId: string, startedAt: number) {
    if (!isMounted.current || activeSubmissionId.current !== submissionId) {
      return;
    }

    if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
      setStatus("error");
      setErrorMessage(
        "This is taking longer than expected. The result may still complete — try checking back shortly."
      );
      return;
    }

    try {
      const response = await axios.get(`${BACKEND_URL}/submission/${submissionId}`);
      const submission = response.data.submission;

      if (!isMounted.current || activeSubmissionId.current !== submissionId) {
        return;
      }

      if (submission.status !== "processing") {
        setStatus(submission.status as SubmissionStatus);
        setOutput(submission.output || "(no output)");
        setExecutionTimeMs(
          typeof submission.executionTimeMs === "number" ? submission.executionTimeMs : null
        );
        setMemoryKb(typeof submission.memoryKb === "number" ? submission.memoryKb : null);
        return;
      }

      setTimeout(() => pollSubmission(submissionId, startedAt), POLL_INTERVAL_MS);
    } catch (err) {
      if (!isMounted.current || activeSubmissionId.current !== submissionId) {
        return;
      }
      console.error(err);
      setStatus("error");
      setErrorMessage("Lost connection while checking the submission status.");
    }
  }

  async function submitCode() {
    if (status === "processing") return; // already running

    if (!code.trim()) {
      setStatus("error");
      setErrorMessage("Write some code before running.");
      return;
    }

    setStatus("processing");
    setOutput("");
    setErrorMessage("");
    setExecutionTimeMs(null);
    setMemoryKb(null);
    activeSubmissionId.current = null;

    try {
      const response = await axios.post(`${BACKEND_URL}/submission`, {
        code,
        language,
        input: customInput,
      });

      const submissionId: string = response.data.id;
      activeSubmissionId.current = submissionId;
      pollSubmission(submissionId, Date.now());
    } catch (err) {
      console.error(err);
      setStatus("error");
      const message =
        axios.isAxiosError(err) && err.response?.data?.message
          ? err.response.data.message
          : "Unable to reach the server. Is the backend running?";
      setErrorMessage(message);
    }
  }

  function downloadCode() {
    const ext = FILE_EXTENSIONS[language];
    const filename = language === "java" ? "Main.java" : `solution.${ext}`;
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // allow re-selecting the same file later
    if (!file) return;

    const languageLabel = SUPPORTED_LANGUAGES.find((l) => l.value === language)?.label;
    const confirmed = window.confirm(
      `Replace your current ${languageLabel} code with the contents of "${file.name}"?`
    );
    if (!confirmed) return;

    const reader = new FileReader();
    reader.onload = () => updateCode(String(reader.result ?? ""));
    reader.readAsText(file);
  }

  function resetCode() {
    const confirmed = window.confirm(
      "Reset to the default starter code? This discards your current code for this language."
    );
    if (!confirmed) return;
    updateCode(DEFAULT_SNIPPETS[language]);
  }

  const isProcessing = status === "processing";
  const showRunMetrics = executionTimeMs !== null || memoryKb !== null;

  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Code2 className="size-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold leading-tight sm:text-base">CodeRunner</h1>
            <p className="hidden text-xs text-muted-foreground sm:block">
              Write, compile and run your code
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="mr-1 hidden items-center gap-0.5 sm:flex">
            <Button
              variant="ghost"
              size="icon-sm"
              title="Decrease font size"
              onClick={() => setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1))}
            >
              <ZoomOut className="size-4" />
            </Button>
            <span className="w-6 text-center text-xs text-muted-foreground">{fontSize}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              title="Increase font size"
              onClick={() => setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1))}
            >
              <ZoomIn className="size-4" />
            </Button>
          </div>

          <Button
            variant="ghost"
            size="icon-sm"
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>

          <Button onClick={submitCode} disabled={isProcessing} className="ml-1 gap-2">
            {isProcessing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Play className="size-4" />
            )}
            Run
          </Button>
        </div>
      </header>

      {/* Body */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
        {/* Editor panel */}
        <div className="flex min-h-0 flex-col overflow-hidden border-b border-border lg:border-b-0 lg:border-r">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-4">
            <span className="text-xs font-medium text-muted-foreground">Language</span>
            <Select
              value={language}
              onValueChange={(value) => setLanguage(value as Language)}
            >
              <SelectTrigger className="h-8 w-[150px]" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <SelectItem key={lang.value} value={lang.value}>
                    {lang.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {language === "java" && (
              <span className="hidden text-xs text-muted-foreground md:inline">
                Public class must be named <code className="rounded bg-muted px-1">Main</code>
              </span>
            )}

            <div className="ml-auto flex items-center gap-0.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".cpp,.java,.js,.py,.txt"
                className="hidden"
                onChange={handleFileSelected}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                title="Upload a code file"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-4" />
              </Button>
              <Button variant="ghost" size="icon-sm" title="Download code" onClick={downloadCode}>
                <Download className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Reset to default starter code"
                onClick={resetCode}
              >
                <RotateCcw className="size-4" />
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1">
            <CodeEditor
              value={code}
              language={language}
              fontSize={fontSize}
              theme={theme}
              onChange={updateCode}
              onRunShortcut={submitCode}
            />
          </div>
        </div>

        {/* Right column: custom input (stdin) + output */}
        <div className="flex min-h-0 flex-col overflow-hidden">
          {/* Custom input */}
          <div className="flex min-h-0 flex-[2] flex-col overflow-hidden border-b border-border">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-card px-4">
              <h2 className="text-sm font-semibold">Custom Input</h2>
              <span className="text-xs text-muted-foreground">stdin</span>
            </div>
            <textarea
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value.slice(0, MAX_INPUT_LENGTH))}
              placeholder="Optional — typed here is what your program reads from stdin (e.g. via cin, Scanner, input())."
              className="flex-1 resize-none bg-background p-3 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
              spellCheck={false}
            />
          </div>

          {/* Output */}
          <div className="flex min-h-0 flex-[3] flex-col overflow-hidden">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-card px-4">
              <h2 className="text-sm font-semibold">Output</h2>
              <div className="flex items-center gap-2">
                {showRunMetrics && (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {executionTimeMs !== null && <span>{executionTimeMs} ms</span>}
                    {memoryKb !== null && <span>{(memoryKb / 1024).toFixed(1)} MB</span>}
                  </span>
                )}
                <span
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
                    STATUS_STYLES[status]
                  )}
                >
                  <StatusIcon status={status} />
                  {STATUS_LABELS[status]}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4">
              {errorMessage ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                  {errorMessage}
                </div>
              ) : output ? (
                <pre className="whitespace-pre-wrap font-mono text-sm text-foreground">{output}</pre>
              ) : (
                <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
                  {isProcessing
                    ? "Running your code…"
                    : "Output will appear here after you run your code."}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
