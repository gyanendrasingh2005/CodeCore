import "dotenv/config";
import fs from "fs";
import path from "path";
import { createClient } from "redis";
import { Prisma } from "./generated/prisma/client";
import { pool, prisma } from "./db.ts";
import { QUEUE_KEYS, REDIS_URL, WORKER_CONFIG } from "./src/config.ts";
import { runSubmission, type TestCaseInput } from "./src/execution/index.ts";

function createRedisClient(label: string) {
    const client = createClient({
        ...(REDIS_URL ? { url: REDIS_URL } : {}),
        socket: {
            reconnectStrategy: (retries) => Math.min(retries * 200, 5_000),
        },
    });
    client.on("error", (err) => console.error(`Redis (${label}) error:`, err.message));
    client.on("reconnecting", () => console.warn(`Redis (${label}) reconnecting...`));
    return client;
}

// Separate connections so blocking queue pops never delay heartbeat writes.
const queueClient = createRedisClient("queue");
const heartbeatClient = createRedisClient("heartbeat");

await Promise.all([queueClient.connect(), heartbeatClient.connect()]);

const codeDir = path.join(process.cwd(), "code");
fs.mkdirSync(codeDir, { recursive: true });

let isShuttingDown = false;

async function writeHeartbeat(): Promise<void> {
    const now = new Date().toISOString();
    let redisOk = false;
    try {
        await heartbeatClient.set(QUEUE_KEYS.workerHeartbeat, now, {
            EX: WORKER_CONFIG.heartbeatTtlSec,
        });
        redisOk = true;
    } catch (err) {
        console.error("Heartbeat Redis write failed:", err instanceof Error ? err.message : err);
    }
    try {
        fs.writeFileSync(
            WORKER_CONFIG.heartbeatFile,
            JSON.stringify({ ts: now, redisConnected: redisOk })
        );
    } catch {
        // Non-fatal if /tmp is unavailable outside Linux.
    }
}

await writeHeartbeat();
const heartbeatTimer = setInterval(() => {
    if (!isShuttingDown) {
        void writeHeartbeat();
    }
}, WORKER_CONFIG.heartbeatIntervalMs);

async function recoverOrphanedJobs(): Promise<void> {
    try {
        let recovered = 0;
        while (true) {
            const raw = await queueClient.rPopLPush(QUEUE_KEYS.processing, QUEUE_KEYS.waiting);
            if (!raw) break;
            recovered++;
        }
        if (recovered > 0) {
            console.warn(
                `Recovered ${recovered} interrupted job(s) from ${QUEUE_KEYS.processing}`
            );
        }
    } catch (err) {
        console.error("Failed to recover interrupted jobs:", err);
    }
}

async function markFailed(submissionId: string, message: string): Promise<void> {
    try {
        await prisma.submission.update({
            where: { id: submissionId },
            data: { status: "failure", output: message },
        });
    } catch (dbError) {
        console.error("Database update error while marking failure:", dbError);
    }
}

async function moveToFailedQueue(rawJob: string, reason: string): Promise<void> {
    try {
        await queueClient.lPush(
            QUEUE_KEYS.failed,
            JSON.stringify({
                failedAt: new Date().toISOString(),
                reason,
                job: rawJob,
            })
        );
    } catch (err) {
        console.error("Failed to push job to failed queue:", err);
    }
}

async function ackProcessingJob(rawJob: string): Promise<void> {
    try {
        await queueClient.lRem(QUEUE_KEYS.processing, 1, rawJob);
    } catch (err) {
        console.error("Failed to ack job from processing queue:", err);
    }
}

async function processJob(rawJob: string): Promise<void> {
    let submissionId: string | undefined;
    let parsed: Record<string, unknown> | undefined;

    try {
        parsed = JSON.parse(rawJob) as Record<string, unknown>;
        submissionId =
            typeof parsed?.submissionId === "string" ? parsed.submissionId : undefined;
        const {
            code,
            language,
            userId,
            input,
            enqueuedAt,
            timeLimitMs,
            memoryLimitMb,
            enableSanitizers,
            strictInput,
            expectedOutput,
            testCases,
        } = parsed ?? {};

        if (!submissionId || typeof code !== "string" || typeof language !== "string") {
            console.error("Malformed job on queue, moving to failed queue:", parsed);
            await moveToFailedQueue(rawJob, "Malformed job payload");
            await ackProcessingJob(rawJob);
            return;
        }

        const queueWaitMs =
            typeof enqueuedAt === "string" && Number.isFinite(Date.parse(enqueuedAt))
                ? Math.max(0, Date.now() - Date.parse(enqueuedAt))
                : null;

        console.log(`Processing submission ${submissionId} for user ${String(userId ?? "unknown")}`);

        const result = await runSubmission(
            language,
            code,
            typeof input === "string" ? input : undefined,
            codeDir,
            {
                timeoutMs: typeof timeLimitMs === "number" ? timeLimitMs : undefined,
                memoryLimitMb: typeof memoryLimitMb === "number" ? memoryLimitMb : undefined,
                enableSanitizers: Boolean(enableSanitizers),
                strictInput: Boolean(strictInput),
                expectedOutput: typeof expectedOutput === "string" ? expectedOutput : undefined,
                testCases: Array.isArray(testCases) ? (testCases as TestCaseInput[]) : undefined,
            }
        );

        await prisma.submission.update({
            where: { id: submissionId },
            data: {
                output: result.output,
                stdout: result.stdout,
                stderr: result.stderr,
                exitCode: result.exitCode,
                signal: result.signal,
                verdict: result.verdict,
                compileTimeMs: result.compileTimeMs,
                compileExitCode: result.compileExitCode,
                queueWaitMs,
                timeLimitMs: result.timeLimitMs,
                memoryLimitMb: result.memoryLimitMb,
                compilerOutput: result.compilerOutput,
                compilerWarnings: result.compilerWarnings,
                diagnostics:
                    result.diagnostics.length > 0
                        ? (result.diagnostics as unknown as Prisma.InputJsonValue)
                        : Prisma.DbNull,
                testResults:
                    result.testResults !== null
                        ? (result.testResults as unknown as Prisma.InputJsonValue)
                        : Prisma.DbNull,
                passedTests: result.passedTests,
                totalTests: result.totalTests,
                sanitizerEnabled: result.sanitizerEnabled,
                status: result.status,
                executionTimeMs: result.executionTimeMs,
                memoryKb: result.memoryKb,
            },
        });

        await ackProcessingJob(rawJob);

        const detail = result.signal ? `signal=${result.signal}` : `exitCode=${result.exitCode}`;
        console.log(`Submission ${submissionId} completed: ${result.status} (${detail})`);
    } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        console.error("Worker error:", errMsg);

        const attempts =
            typeof parsed?.attempts === "number"
                ? parsed.attempts + 1
                : WORKER_CONFIG.maxJobAttempts;

        if (submissionId && parsed && attempts < WORKER_CONFIG.maxJobAttempts) {
            console.warn(
                `Re-queueing submission ${submissionId} (attempt ${attempts}/${WORKER_CONFIG.maxJobAttempts})`
            );
            try {
                await queueClient.lPush(
                    QUEUE_KEYS.waiting,
                    JSON.stringify({ ...parsed, attempts })
                );
                await ackProcessingJob(rawJob);
                return;
            } catch (requeueErr) {
                console.error("Failed to re-queue job:", requeueErr);
            }
        }

        if (submissionId) {
            await markFailed(submissionId, "Internal execution error while running submission.");
        }
        await moveToFailedQueue(rawJob, errMsg);
        await ackProcessingJob(rawJob);
    }
}

await recoverOrphanedJobs();
console.log("Worker started. Waiting for submissions...");

async function mainLoop(): Promise<void> {
    while (!isShuttingDown) {
        let rawJob: string | null = null;
        try {
            rawJob = await queueClient.blMove(
                QUEUE_KEYS.waiting,
                QUEUE_KEYS.processing,
                "RIGHT",
                "LEFT",
                WORKER_CONFIG.blmoveTimeoutSec
            );
        } catch (queueError) {
            if (isShuttingDown) break;
            console.error(
                "Redis queue error:",
                queueError instanceof Error ? queueError.message : queueError
            );
            await new Promise((resolve) => setTimeout(resolve, 1_000));
            continue;
        }

        if (rawJob) {
            await processJob(rawJob);
        }
    }
}

async function shutdown(signal: string): Promise<void> {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearInterval(heartbeatTimer);
    console.log(`Received ${signal}. Shutting down worker gracefully...`);

    const forceTimer = setTimeout(() => {
        console.error("Forced worker shutdown after timeout");
        process.exit(1);
    }, 15_000);
    forceTimer.unref();

    try {
        await loopPromise;
    } catch {
        // Logged inside mainLoop.
    }

    try {
        if (heartbeatClient.isOpen) {
            await heartbeatClient.del(QUEUE_KEYS.workerHeartbeat);
            await heartbeatClient.quit();
        }
    } catch (err) {
        console.error("Error closing heartbeat Redis client:", err);
    }

    try {
        if (queueClient.isOpen) await queueClient.quit();
    } catch (err) {
        console.error("Error closing queue Redis client:", err);
    }

    try {
        await prisma.$disconnect();
        await pool.end();
    } catch (err) {
        console.error("Error closing Postgres:", err);
    }

    try {
        if (fs.existsSync(WORKER_CONFIG.heartbeatFile)) {
            fs.unlinkSync(WORKER_CONFIG.heartbeatFile);
        }
    } catch {
        // Ignore cleanup failure.
    }

    clearTimeout(forceTimer);
    process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection in worker:", reason);
});

process.on("uncaughtException", (err) => {
    console.error("Uncaught exception in worker:", err);
    void shutdown("uncaughtException");
});

const loopPromise = mainLoop();
await loopPromise;
