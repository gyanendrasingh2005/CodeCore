import type { Language } from "@/lib/config";

// "idle" and "error" are client-only states; the rest match the backend's
// Prisma SubmissionStatus enum.
export type SubmissionStatus =
  | "idle"
  | "processing"
  | "success"
  | "wrong_answer"
  | "compile_error"
  | "runtime_error"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "output_limit_exceeded"
  | "non_zero_exit"
  | "failure"
  | "error";

export interface CompilerDiagnostic {
  file: string;
  line: number | null;
  column: number | null;
  severity: "error" | "warning" | "note";
  message: string;
  raw: string;
}

export interface TestCaseResult {
  index: number;
  passed: boolean;
  status: SubmissionStatus;
  executionTimeMs: number | null;
  memoryKb: number | null;
  exitCode: number | null;
  signal: string | null;
  isHidden: boolean;
  input?: string;
  expectedOutput?: string;
  actualOutput?: string;
}

export interface SubmissionRecord {
  id: string;
  code: string;
  language: Language;
  input: string | null;
  expectedOutput: string | null;
  output: string | null;
  stdout: string | null;
  stderr: string | null;
  exitCode: number | null;
  signal: string | null;
  verdict: string | null;
  compileTimeMs: number | null;
  compileExitCode: number | null;
  queueWaitMs: number | null;
  timeLimitMs: number | null;
  memoryLimitMb: number | null;
  compilerOutput: string | null;
  compilerWarnings: string | null;
  diagnostics: CompilerDiagnostic[] | null;
  testResults: TestCaseResult[] | null;
  passedTests: number | null;
  totalTests: number | null;
  sanitizerEnabled: boolean;
  executionTimeMs: number | null;
  memoryKb: number | null;
  status: SubmissionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSubmissionPayload {
  code: string;
  language: Language;
  input: string;
  expectedOutput?: string;
  enableSanitizers?: boolean;
  strictInput?: boolean;
}
