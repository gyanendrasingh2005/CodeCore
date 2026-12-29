import { pool, prisma } from "../../db.ts";
import { LIMITS, QUEUE_KEYS } from "../config.ts";
import { redisClient } from "../lib/redis.ts";

export type ServiceHealth = "HEALTHY" | "DEGRADED" | "UNHEALTHY";

export interface HealthReport {
    status: ServiceHealth;
    checkedAt: string;
    services: {
        backend: { status: ServiceHealth; uptimeSec: number };
        database: {
            status: ServiceHealth;
            latencyMs: number | null;
            pool: { total: number; idle: number; waiting: number };
            error?: string;
        };
        redis: {
            status: ServiceHealth;
            latencyMs: number | null;
            error?: string;
        };
        worker: {
            status: ServiceHealth;
            lastHeartbeat: string | null;
        };
        queue: {
            status: ServiceHealth;
            waiting: number;
            active: number;
            failed: number;
            stuckInDb: number;
        };
    };
}

export async function getSystemHealth(): Promise<{
    httpStatus: 200 | 503;
    report: HealthReport;
}> {
    const checkedAt = new Date().toISOString();

    let dbStatus: ServiceHealth = "UNHEALTHY";
    let dbLatencyMs: number | null = null;
    let dbError: string | undefined;
    let stuckProcessingCount = 0;

    try {
        const start = Date.now();
        await prisma.$queryRaw`SELECT 1`;
        dbLatencyMs = Date.now() - start;
        stuckProcessingCount = await prisma.submission.count({
            where: {
                status: "processing",
                updatedAt: { lt: new Date(Date.now() - LIMITS.stuckJobThresholdMs) },
            },
        });
        dbStatus = "HEALTHY";
    } catch (err) {
        dbError = err instanceof Error ? err.message : "Database check failed";
    }

    let redisStatus: ServiceHealth = "UNHEALTHY";
    let redisLatencyMs: number | null = null;
    let redisError: string | undefined;
    let queueStatus: ServiceHealth = "UNHEALTHY";
    let waiting = 0;
    let active = 0;
    let failed = 0;
    let workerStatus: ServiceHealth = "UNHEALTHY";
    let workerHeartbeat: string | null = null;

    try {
        const start = Date.now();
        const pong = await redisClient.ping();
        redisLatencyMs = Date.now() - start;

        if (pong === "PONG") {
            redisStatus = "HEALTHY";
            const [w, a, f, hb] = await Promise.all([
                redisClient.lLen(QUEUE_KEYS.waiting),
                redisClient.lLen(QUEUE_KEYS.processing),
                redisClient.lLen(QUEUE_KEYS.failed),
                redisClient.get(QUEUE_KEYS.workerHeartbeat),
            ]);
            waiting = w;
            active = a;
            failed = f;
            workerHeartbeat = hb;

            workerStatus = hb ? "HEALTHY" : "UNHEALTHY";
            queueStatus = stuckProcessingCount > 0 || failed > 0 ? "DEGRADED" : "HEALTHY";
        } else {
            redisError = `Unexpected PING response: ${pong}`;
        }
    } catch (err) {
        redisError = err instanceof Error ? err.message : "Redis check failed";
    }

    let overall: ServiceHealth = "HEALTHY";
    if (dbStatus === "UNHEALTHY" || redisStatus === "UNHEALTHY") {
        overall = "UNHEALTHY";
    } else if (workerStatus !== "HEALTHY" || queueStatus !== "HEALTHY") {
        overall = "DEGRADED";
    }

    return {
        httpStatus: overall === "UNHEALTHY" ? 503 : 200,
        report: {
            status: overall,
            checkedAt,
            services: {
                backend: {
                    status: "HEALTHY",
                    uptimeSec: Math.floor(process.uptime()),
                },
                database: {
                    status: dbStatus,
                    latencyMs: dbLatencyMs,
                    pool: {
                        total: pool.totalCount,
                        idle: pool.idleCount,
                        waiting: pool.waitingCount,
                    },
                    ...(dbError ? { error: dbError } : {}),
                },
                redis: {
                    status: redisStatus,
                    latencyMs: redisLatencyMs,
                    ...(redisError ? { error: redisError } : {}),
                },
                worker: {
                    status: workerStatus,
                    lastHeartbeat: workerHeartbeat,
                },
                queue: {
                    status: queueStatus,
                    waiting,
                    active,
                    failed,
                    stuckInDb: stuckProcessingCount,
                },
            },
        },
    };
}
