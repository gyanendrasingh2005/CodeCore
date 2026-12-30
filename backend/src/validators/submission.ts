import {
    LIMITS,
    SUPPORTED_LANGUAGES,
    type SupportedLanguage,
} from "../config.ts";

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TestCasePayload {
    input: string;
    expectedOutput: string;
    isHidden: boolean;
}

export interface ValidatedSubmissionInput {
    code: string;
    language: SupportedLanguage;
    input: string | null;
    expectedOutput: string | null;
    testCases: TestCasePayload[] | null;
    timeLimitMs: number;
    memoryLimitMb: number;
    enableSanitizers: boolean;
    strictInput: boolean;
    userId: string;
    questionId: string;
}

export type ValidationResult<T> =
    | { ok: true; value: T }
    | { ok: false; message: string };

export function isValidUuid(value: string): boolean {
    return UUID_REGEX.test(value);
}

function validateTestCases(
    raw: unknown
): ValidationResult<TestCasePayload[] | null> {
    if (raw === undefined || raw === null) {
        return { ok: true, value: null };
    }
    if (!Array.isArray(raw)) {
        return { ok: false, message: "testCases must be an array" };
    }
    if (raw.length > LIMITS.maxTestCases) {
        return {
            ok: false,
            message: `testCases cannot exceed ${LIMITS.maxTestCases} items`,
        };
    }

    const cases: TestCasePayload[] = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            return { ok: false, message: `testCases[${i}] must be an object` };
        }
        const tc = item as Record<string, unknown>;
        if (tc.input !== undefined && tc.input !== null && typeof tc.input !== "string") {
            return { ok: false, message: `testCases[${i}].input must be a string` };
        }
        if (typeof tc.expectedOutput !== "string") {
            return {
                ok: false,
                message: `testCases[${i}].expectedOutput must be a string`,
            };
        }
        const inputStr = typeof tc.input === "string" ? tc.input : "";
        if (inputStr.length > LIMITS.maxInputLength) {
            return {
                ok: false,
                message: `testCases[${i}].input exceeds ${LIMITS.maxInputLength} characters`,
            };
        }
        if (tc.expectedOutput.length > LIMITS.maxExpectedOutputLength) {
            return {
                ok: false,
                message: `testCases[${i}].expectedOutput exceeds ${LIMITS.maxExpectedOutputLength} characters`,
            };
        }
        if (inputStr.includes("\0") || tc.expectedOutput.includes("\0")) {
            return {
                ok: false,
                message: `testCases[${i}] must not contain null bytes`,
            };
        }
        cases.push({
            input: inputStr,
            expectedOutput: tc.expectedOutput,
            isHidden: Boolean(tc.isHidden),
        });
    }

    return { ok: true, value: cases.length > 0 ? cases : null };
}

export function validateCreateSubmission(
    body: unknown
): ValidationResult<ValidatedSubmissionInput> {
    const payload = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const {
        userId,
        questionId,
        code,
        language,
        input,
        expectedOutput,
        testCases,
        timeLimitMs,
        memoryLimitMb,
        enableSanitizers,
        strictInput,
    } = payload;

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
        expectedOutput !== undefined &&
        expectedOutput !== null &&
        typeof expectedOutput !== "string"
    ) {
        return { ok: false, message: "expectedOutput must be a string" };
    }

    if (
        typeof expectedOutput === "string" &&
        expectedOutput.length > LIMITS.maxExpectedOutputLength
    ) {
        return {
            ok: false,
            message: `expectedOutput exceeds maximum length of ${LIMITS.maxExpectedOutputLength} characters`,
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
        (typeof expectedOutput === "string" && expectedOutput.includes("\0")) ||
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

    let resolvedTimeLimit = LIMITS.defaultTimeLimitMs;
    if (timeLimitMs !== undefined && timeLimitMs !== null) {
        if (
            typeof timeLimitMs !== "number" ||
            !Number.isFinite(timeLimitMs) ||
            timeLimitMs < LIMITS.minTimeLimitMs ||
            timeLimitMs > LIMITS.maxTimeLimitMs
        ) {
            return {
                ok: false,
                message: `timeLimitMs must be between ${LIMITS.minTimeLimitMs} and ${LIMITS.maxTimeLimitMs}`,
            };
        }
        resolvedTimeLimit = Math.round(timeLimitMs);
    }

    let resolvedMemoryLimit = LIMITS.defaultMemoryLimitMb;
    if (memoryLimitMb !== undefined && memoryLimitMb !== null) {
        if (
            typeof memoryLimitMb !== "number" ||
            !Number.isFinite(memoryLimitMb) ||
            memoryLimitMb < LIMITS.minMemoryLimitMb ||
            memoryLimitMb > LIMITS.maxMemoryLimitMb
        ) {
            return {
                ok: false,
                message: `memoryLimitMb must be between ${LIMITS.minMemoryLimitMb} and ${LIMITS.maxMemoryLimitMb}`,
            };
        }
        resolvedMemoryLimit = Math.round(memoryLimitMb);
    }

    if (
        enableSanitizers !== undefined &&
        enableSanitizers !== null &&
        typeof enableSanitizers !== "boolean"
    ) {
        return { ok: false, message: "enableSanitizers must be a boolean" };
    }

    if (
        strictInput !== undefined &&
        strictInput !== null &&
        typeof strictInput !== "boolean"
    ) {
        return { ok: false, message: "strictInput must be a boolean" };
    }

    const validatedCases = validateTestCases(testCases);
    if (!validatedCases.ok) {
        return validatedCases;
    }

    return {
        ok: true,
        value: {
            code,
            language: language as SupportedLanguage,
            input: typeof input === "string" ? input : null,
            expectedOutput:
                typeof expectedOutput === "string" && expectedOutput.length > 0
                    ? expectedOutput
                    : null,
            testCases: validatedCases.value,
            timeLimitMs: resolvedTimeLimit,
            memoryLimitMb: resolvedMemoryLimit,
            enableSanitizers: language === "cpp" && Boolean(enableSanitizers),
            strictInput:
                language === "cpp" &&
                (typeof strictInput === "boolean" ? strictInput : true),
            userId: typeof userId === "string" && userId ? userId : "1",
            questionId: typeof questionId === "string" && questionId ? questionId : "1",
        },
    };
}
