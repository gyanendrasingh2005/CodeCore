export const REDIS_URL = process.env.REDIS_URL;

export const QUEUE_KEYS = {
    waiting: "problems",
    processing: "problems:processing",
    failed: "problems:failed",
    workerHeartbeat: "worker:heartbeat",
} as const;

export const WORKER_CONFIG = {
    heartbeatFile: "/tmp/worker.heartbeat",
    heartbeatTtlSec: 15,
    heartbeatIntervalMs: 5_000,
    maxJobAttempts: Number(process.env.MAX_JOB_ATTEMPTS) || 3,
    blmoveTimeoutSec: 2,
} as const;

export const EXECUTION_LIMITS = {
    defaultTimeoutMs: Number(process.env.EXECUTION_TIMEOUT_MS) || 10_000,
    defaultMemoryLimitMb: Number(process.env.MEMORY_LIMIT_MB) || 256,
    defaultMaxOutputLength: Number(process.env.MAX_OUTPUT_LENGTH) || 50_000,
    memoryPollIntervalMs: 20,
} as const;
