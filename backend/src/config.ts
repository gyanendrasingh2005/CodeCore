export const PORT = Number(process.env.PORT) || 8080;
export const REDIS_URL = process.env.REDIS_URL;
export const ALLOWED_ORIGIN = process.env.FRONTEND_URL || "*";

export const QUEUE_KEYS = {
    waiting: "problems",
    processing: "problems:processing",
    failed: "problems:failed",
    workerHeartbeat: "worker:heartbeat",
} as const;

export const SUPPORTED_LANGUAGES = ["cpp", "java", "js", "python"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LIMITS = {
    maxCodeLength: 20_000,
    maxInputLength: 10_000,
    maxExpectedOutputLength: 50_000,
    maxTestCases: 20,
    maxIdLength: 100,
    minTimeLimitMs: 100,
    maxTimeLimitMs: 10_000,
    defaultTimeLimitMs: Number(process.env.EXECUTION_TIMEOUT_MS) || 10_000,
    minMemoryLimitMb: 32,
    maxMemoryLimitMb: 512,
    defaultMemoryLimitMb: Number(process.env.MEMORY_LIMIT_MB) || 256,
    stuckJobThresholdMs: 2 * 60_000,
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX) || 30,
    rateLimitWindowSec: Number(process.env.RATE_LIMIT_WINDOW_SEC) || 60,
} as const;
