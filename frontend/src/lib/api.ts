import axios from "axios";
import { BACKEND_URL } from "@/lib/config";
import type {
  CreateSubmissionPayload,
  SubmissionRecord,
} from "@/types/submission";

export async function createSubmission(
  payload: CreateSubmissionPayload
): Promise<string> {
  const response = await axios.post<{ id: string }>(
    `${BACKEND_URL}/submission`,
    payload
  );
  return response.data.id;
}

export async function fetchSubmission(id: string): Promise<SubmissionRecord> {
  const response = await axios.get<{ submission: SubmissionRecord }>(
    `${BACKEND_URL}/submission/${id}`
  );
  return response.data.submission;
}

export function extractApiErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const serverMessage = err.response?.data?.message;
    if (typeof serverMessage === "string" && serverMessage.length > 0) {
      return serverMessage;
    }
  }
  return "Unable to reach the server. Is the backend running?";
}
