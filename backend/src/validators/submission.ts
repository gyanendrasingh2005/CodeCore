import {
    LIMITS,
    SUPPORTED_LANGUAGES,
    type SupportedLanguage,
} from "../config.ts";

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ValidatedSubmissionInput {
    code: string;
    language: SupportedLanguage;
    input: string | null;
    userId: string;
    questionId: string;
}

export type ValidationResult<T> =
    | { ok: true; value: T }
    | { ok: false; message: string };

export function isValidUuid(value: string): boolean {
    return UUID_REGEX.test(value);
}

export function validateCreateSubmission(
    body: unknown
): ValidationResult<ValidatedSubmissionInput> {
    const payload = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const { userId, questionId, code, language, input } = payload;

    if (typeof code !== "string" || code.trim().length === 0) {
        return { ok: false, message: "code is required" };
    }

    if (code.length > LIMITS.maxCodeLength) {
        return {
            ok: false,
            message: `code exceeds maximum length of ${LIMITS.maxCodeLength} characters`,
        };
    }

    if (input !== undefined && input !== null && typeof input !== "string") {
        return { ok: false, message: "input must be a string" };
    }

    if (typeof input === "string" && input.length > LIMITS.maxInputLength) {
        return {
            ok: false,
            message: `input exceeds maximum length of ${LIMITS.maxInputLength} characters`,
        };
    }

    if (
        userId !== undefined &&
        userId !== null &&
        (typeof userId !== "string" || userId.length > LIMITS.maxIdLength)
    ) {
        return {
            ok: false,
            message: `userId must be a string up to ${LIMITS.maxIdLength} characters`,
        };
    }

    if (
        questionId !== undefined &&
        questionId !== null &&
        (typeof questionId !== "string" || questionId.length > LIMITS.maxIdLength)
    ) {
        return {
            ok: false,
            message: `questionId must be a string up to ${LIMITS.maxIdLength} characters`,
        };
    }

    // PostgreSQL TEXT columns reject UTF-8 NUL (0x00) bytes with SQLSTATE 22021.
    if (
        code.includes("\0") ||
        (typeof input === "string" && input.includes("\0")) ||
        (typeof userId === "string" && userId.includes("\0")) ||
        (typeof questionId === "string" && questionId.includes("\0"))
    ) {
        return { ok: false, message: "Request fields must not contain null bytes" };
    }

    if (
        typeof language !== "string" ||
        !SUPPORTED_LANGUAGES.includes(language as SupportedLanguage)
    ) {
        return {
            ok: false,
            message: `language must be one of: ${SUPPORTED_LANGUAGES.join(", ")}`,
        };
    }

    return {
        ok: true,
        value: {
            code,
            language: language as SupportedLanguage,
            input: typeof input === "string" ? input : null,
            userId: typeof userId === "string" && userId ? userId : "1",
            questionId: typeof questionId === "string" && questionId ? questionId : "1",
        },
    };
}
