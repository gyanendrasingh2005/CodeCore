import type { Language } from "@/lib/config";

// "idle" and "error" are client-only states; the rest match the backend's
// Prisma SubmissionStatus enum.
export type SubmissionStatus =
  | "idle"
  | "processing"
  | "success"
  | "compile_error"
  | "runtime_error"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "output_limit_exceeded"
  | "non_zero_exit"
  | "failure"
  | "error";

export interface SubmissionRecord {
  id: string;
  code: string;
  language: Language;
  input: string | null;
  output: string | null;
  stdout: string | null;
  stderr: string | null;
  exitCode: number | null;
  signal: string | null;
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
}
