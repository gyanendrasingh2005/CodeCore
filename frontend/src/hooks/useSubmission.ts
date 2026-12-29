import { useEffect, useRef, useState } from "react";
import {
  createSubmission,
  extractApiErrorMessage,
  fetchSubmission,
} from "@/lib/api";
import {
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  type Language,
} from "@/lib/config";
import type { SubmissionStatus } from "@/types/submission";

export interface UseSubmissionResult {
  status: SubmissionStatus;
  output: string;
  stdout: string;
  stderr: string;
  errorMessage: string;
  executionTimeMs: number | null;
  memoryKb: number | null;
  isProcessing: boolean;
  run: (code: string, language: Language, input: string) => Promise<void>;
}

export function useSubmission(): UseSubmissionResult {
  const [status, setStatus] = useState<SubmissionStatus>("idle");
  const [output, setOutput] = useState("");
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [executionTimeMs, setExecutionTimeMs] = useState<number | null>(null);
  const [memoryKb, setMemoryKb] = useState<number | null>(null);

  const activeSubmissionId = useRef<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMounted = useRef(true);

  function clearPollTimer() {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      clearPollTimer();
    };
  }, []);

  async function poll(submissionId: string, startedAt: number) {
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
      const submission = await fetchSubmission(submissionId);
      if (!isMounted.current || activeSubmissionId.current !== submissionId) {
        return;
      }

      if (submission.status !== "processing") {
        setStatus(submission.status);
        setOutput(submission.output || "(no output)");
        setStdout(typeof submission.stdout === "string" ? submission.stdout : "");
        setStderr(typeof submission.stderr === "string" ? submission.stderr : "");
        setExecutionTimeMs(
          typeof submission.executionTimeMs === "number"
            ? submission.executionTimeMs
            : null
        );
        setMemoryKb(
          typeof submission.memoryKb === "number" ? submission.memoryKb : null
        );
        return;
      }

      clearPollTimer();
      pollTimerRef.current = setTimeout(
        () => void poll(submissionId, startedAt),
        POLL_INTERVAL_MS
      );
    } catch (err) {
      if (!isMounted.current || activeSubmissionId.current !== submissionId) {
        return;
      }
      console.error(err);
      setStatus("error");
      setErrorMessage("Lost connection while checking the submission status.");
    }
  }

  async function run(code: string, language: Language, input: string) {
    if (status === "processing") return;

    if (!code.trim()) {
      setStatus("error");
      setErrorMessage("Write some code before running.");
      return;
    }

    clearPollTimer();
    setStatus("processing");
    setOutput("");
    setStdout("");
    setStderr("");
    setErrorMessage("");
    setExecutionTimeMs(null);
    setMemoryKb(null);
    activeSubmissionId.current = null;

    try {
      const submissionId = await createSubmission({ code, language, input });
      activeSubmissionId.current = submissionId;
      void poll(submissionId, Date.now());
    } catch (err) {
      console.error(err);
      setStatus("error");
      setErrorMessage(extractApiErrorMessage(err));
    }
  }

  return {
    status,
    output,
    stdout,
    stderr,
    errorMessage,
    executionTimeMs,
    memoryKb,
    isProcessing: status === "processing",
    run,
  };
}
