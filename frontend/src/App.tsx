import { useEffect, useRef, useState } from "react";
import {
  Code2,
  Download,
  Loader2,
  Moon,
  Play,
  RotateCcw,
  Sun,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CodeEditor } from "@/components/CodeEditor";
import { STATUS_LABELS, StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSubmission } from "@/hooks/useSubmission";
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_SNIPPETS,
  FILE_EXTENSIONS,
  MAX_FONT_SIZE,
  MAX_INPUT_LENGTH,
  MIN_FONT_SIZE,
  STORAGE_KEYS,
  SUPPORTED_LANGUAGES,
  type Language,
} from "@/lib/config";
import { parseCodeByLanguage, readStorage, writeStorage } from "@/lib/storage";

const LIMIT_WARNING_STATUSES = new Set([
  "time_limit_exceeded",
  "memory_limit_exceeded",
  "output_limit_exceeded",
  "non_zero_exit",
]);

export function App() {
  const [language, setLanguage] = useState<Language>(() =>
    readStorage(STORAGE_KEYS.language, "cpp" as Language, (raw) =>
      SUPPORTED_LANGUAGES.some((l) => l.value === raw) ? (raw as Language) : "cpp"
    )
  );

  const [codeByLanguage, setCodeByLanguage] = useState<Record<Language, string>>(() =>
    readStorage(STORAGE_KEYS.codeByLanguage, DEFAULT_SNIPPETS, parseCodeByLanguage)
  );

  const [customInput, setCustomInput] = useState(() =>
    readStorage(STORAGE_KEYS.customInput, "", (raw) => raw)
  );

  const [theme, setTheme] = useState<"light" | "dark">(() =>
    readStorage(STORAGE_KEYS.theme, "dark" as const, (raw) =>
      raw === "light" ? "light" : "dark"
    )
  );

  const [fontSize, setFontSize] = useState(() =>
    readStorage(STORAGE_KEYS.fontSize, DEFAULT_FONT_SIZE, (raw) => {
      const n = Number(raw);
      return Number.isFinite(n)
        ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, n))
        : DEFAULT_FONT_SIZE;
    })
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const {
    status,
    output,
    stdout,
    stderr,
    errorMessage,
    executionTimeMs,
    memoryKb,
    isProcessing,
    run,
  } = useSubmission();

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
  const showRunMetrics = executionTimeMs !== null || memoryKb !== null;

  function updateCode(value: string) {
    setCodeByLanguage((prev) => ({ ...prev, [language]: value }));
  }

  function submitCode() {
    void run(code, language, customInput);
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
    event.target.value = "";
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

  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground">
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

      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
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

        <div className="flex min-h-0 flex-col overflow-hidden">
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
                <StatusBadge status={status} />
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4">
              {errorMessage ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                  {errorMessage}
                </div>
              ) : stdout && stderr ? (
                <div className="space-y-4">
                  {LIMIT_WARNING_STATUSES.has(status) && (
                    <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs font-medium text-warning">
                      {STATUS_LABELS[status]}
                    </div>
                  )}
                  <div>
                    <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      stdout
                    </p>
                    <pre className="whitespace-pre-wrap font-mono text-sm text-foreground">
                      {stdout}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3">
                    <p className="mb-1 text-xs font-medium uppercase tracking-wide text-destructive">
                      stderr
                    </p>
                    <pre className="whitespace-pre-wrap font-mono text-sm text-destructive">
                      {stderr}
                    </pre>
                  </div>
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
