import "dotenv/config";
import express from "express";
import cors from "cors";
import { pool, prisma } from "./db.ts";
import { ALLOWED_ORIGIN, PORT } from "./src/config.ts";
import { redisClient } from "./src/lib/redis.ts";
import { submissionRateLimiter } from "./src/middleware/rateLimit.ts";
import { getSystemHealth } from "./src/services/health.ts";
import {
    createAndEnqueueSubmission,
    findSubmissionById,
    QueueUnavailableError,
} from "./src/services/submissions.ts";
import {
    isValidUuid,
    validateCreateSubmission,
} from "./src/validators/submission.ts";

const app = express();
app.disable("x-powered-by");

app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
});

app.use(cors({ origin: ALLOWED_ORIGIN }));
app.use(express.json({ limit: "1mb" }));

await redisClient.connect();

app.get("/health", async (_req, res) => {
    const { httpStatus, report } = await getSystemHealth();
    res.status(httpStatus).json(report);
});

app.post("/submission", submissionRateLimiter, async (req, res) => {
    const validation = validateCreateSubmission(req.body);
    if (!validation.ok) {
        return res.status(400).json({ message: validation.message });
    }

    try {
        const submission = await createAndEnqueueSubmission(validation.value);
        res.status(201).json({ message: "processing", id: submission.id });
    } catch (error) {
        if (error instanceof QueueUnavailableError) {
            return res.status(503).json({ message: error.message });
        }
        console.error("Failed to create submission:", error);
        res.status(500).json({ message: "Something went wrong" });
    }
});

app.get("/submission/:id", async (req, res) => {
    if (!isValidUuid(req.params.id)) {
        return res.status(400).json({ message: "Invalid submission ID format" });
    }

    try {
        const submission = await findSubmissionById(req.params.id);
        if (!submission) {
            return res.status(404).json({ message: "Submission not found" });
        }
        res.json({ submission });
    } catch (error) {
        console.error("Failed to fetch submission:", error);
        res.status(500).json({ message: "Something went wrong" });
    }
});

app.use(
    (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _next: express.NextFunction
    ) => {
        const bodyErr = err as { status?: number; type?: string };
        if (err instanceof SyntaxError && bodyErr?.status === 400) {
            return res.status(400).json({ message: "Invalid JSON payload" });
        }
        if (bodyErr?.type === "entity.too.large" || bodyErr?.status === 413) {
            return res.status(413).json({ message: "Request body too large" });
        }
        console.error("Unhandled error:", err);
        res.status(500).json({ message: "Internal server error" });
    }
);

const server = app.listen(PORT, () => {
    console.log(`Backend running on port ${PORT}`);
});

let shuttingDown = false;
async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}. Shutting down backend gracefully...`);

    const forceTimer = setTimeout(() => {
        console.error("Forced shutdown after timeout");
        process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async () => {
        try {
            if (redisClient.isOpen) await redisClient.quit();
        } catch (err) {
            console.error("Error closing Redis:", err);
        }
        try {
            await prisma.$disconnect();
            await pool.end();
        } catch (err) {
            console.error("Error closing Postgres:", err);
        }
        clearTimeout(forceTimer);
        process.exit(0);
    });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
    console.error("Uncaught exception:", err);
    void shutdown("uncaughtException");
});
