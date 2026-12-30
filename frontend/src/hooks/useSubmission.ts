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
import type { SubmissionRecord, SubmissionStatus } from "@/types/submission";

export interface RunOptions {
  expectedOutput?: string;
  enableSanitizers?: boolean;
  strictInput?: boolean;
}

export interface UseSubmissionResult {
  status: SubmissionStatus;
  submission: SubmissionRecord | null;
  errorMessage: string;
  isProcessing: boolean;
  run: (
    code: string,
    language: Language,
    input: string,
    options?: RunOptions
  ) => Promise<void>;
}

export function useSubmission(): UseSubmissionResult {
  const [status, setStatus] = useState<SubmissionStatus>("idle");
  const [submission, setSubmission] = useState<SubmissionRecord | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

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
      const record = await fetchSubmission(submissionId);
      if (!isMounted.current || activeSubmissionId.current !== submissionId) {
        return;
      }

      if (record.status !== "processing") {
        setStatus(record.status);
        setSubmission(record);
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

  async function run(
    code: string,
    language: Language,
    input: string,
    options?: RunOptions
  ) {
    if (status === "processing") return;

    if (!code.trim()) {
      setStatus("error");
      setErrorMessage("Write some code before running.");
      return;
    }

    clearPollTimer();
    setStatus("processing");
    setSubmission(null);
    setErrorMessage("");
    activeSubmissionId.current = null;

    try {
      const submissionId = await createSubmission({
        code,
        language,
        input,
        ...(options?.expectedOutput
          ? { expectedOutput: options.expectedOutput }
          : {}),
        ...(options?.enableSanitizers ? { enableSanitizers: true } : {}),
        ...(options?.strictInput ? { strictInput: true } : {}),
      });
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
    submission,
    errorMessage,
    isProcessing: status === "processing",
    run,
  };
}
