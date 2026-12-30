import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { SubmissionStatus } from "@/types/submission";

export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  idle: "Ready",
  processing: "Running…",
  success: "Success",
  wrong_answer: "Wrong Answer",
  compile_error: "Compilation Error",
  time_limit_exceeded: "Time Limit Exceeded",
  memory_limit_exceeded: "Memory Limit Exceeded",
  output_limit_exceeded: "Output Limit Exceeded",
  non_zero_exit: "Non-zero Exit",
  runtime_error: "Runtime Error",
  failure: "Failed",
  error: "Error",
};

const STATUS_STYLES: Record<SubmissionStatus, string> = {
  idle: "bg-secondary text-secondary-foreground",
  processing: "bg-warning/20 text-warning",
  success: "bg-success/20 text-success",
  wrong_answer: "bg-destructive/20 text-destructive",
  compile_error: "bg-warning/20 text-warning",
  time_limit_exceeded: "bg-warning/20 text-warning",
  memory_limit_exceeded: "bg-destructive/20 text-destructive",
  output_limit_exceeded: "bg-warning/20 text-warning",
  non_zero_exit: "bg-warning/20 text-warning",
  runtime_error: "bg-destructive/20 text-destructive",
  failure: "bg-destructive/20 text-destructive",
  error: "bg-destructive/20 text-destructive",
};

function StatusIcon({ status }: { status: SubmissionStatus }) {
  switch (status) {
    case "success":
      return <CheckCircle2 className="size-3.5" />;
    case "processing":
      return <Loader2 className="size-3.5 animate-spin" />;
    case "compile_error":
    case "output_limit_exceeded":
    case "non_zero_exit":
      return <AlertTriangle className="size-3.5" />;
    case "time_limit_exceeded":
      return <Clock className="size-3.5" />;
    case "wrong_answer":
    case "memory_limit_exceeded":
    case "runtime_error":
    case "failure":
    case "error":
      return <XCircle className="size-3.5" />;
    default:
      return null;
  }
}

export function StatusBadge({
  status,
  labelOverride,
}: {
  status: SubmissionStatus;
  labelOverride?: string | null;
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        STATUS_STYLES[status]
      )}
    >
      <StatusIcon status={status} />
      {labelOverride || STATUS_LABELS[status]}
    </span>
  );
}
