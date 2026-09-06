import "dotenv/config";
import express from "express";
import cors from "cors";
import { createClient } from "redis";
import { prisma } from "./db";

const PORT = Number(process.env.PORT) || 8080;
const REDIS_URL = process.env.REDIS_URL; // undefined -> redis client defaults to localhost:6379
const ALLOWED_ORIGIN = process.env.FRONTEND_URL || "*";

const SUPPORTED_LANGUAGES = ["cpp", "java", "js", "python"] as const;
type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

const MAX_CODE_LENGTH = 20_000; // ~20KB of source is more than enough for this use case
const MAX_INPUT_LENGTH = 10_000; // stdin provided by the user for the run

const app = express();

app.use(cors({ origin: ALLOWED_ORIGIN }));
app.use(express.json({ limit: "1mb" }));

const redisClient = createClient(REDIS_URL ? { url: REDIS_URL } : undefined);

redisClient.on("error", (err) => {
    console.error("Redis client error:", err);
});

await redisClient.connect();

app.get("/health", async (_req, res) => {
    res.json({ status: "ok" });
});

app.post("/submission", async (req, res) => {
    try {
        const { userId, questionId, code, language, input } = req.body ?? {};

        if (typeof code !== "string" || code.trim().length === 0) {
            return res.status(400).json({ message: "code is required" });
        }

        if (code.length > MAX_CODE_LENGTH) {
            return res.status(400).json({
                message: `code exceeds maximum length of ${MAX_CODE_LENGTH} characters`,
            });
        }

        if (input !== undefined && input !== null && typeof input !== "string") {
            return res.status(400).json({ message: "input must be a string" });
        }

        if (typeof input === "string" && input.length > MAX_INPUT_LENGTH) {
            return res.status(400).json({
                message: `input exceeds maximum length of ${MAX_INPUT_LENGTH} characters`,
            });
        }

        if (
            typeof language !== "string" ||
            !SUPPORTED_LANGUAGES.includes(language as SupportedLanguage)
        ) {
            return res.status(400).json({
                message: `language must be one of: ${SUPPORTED_LANGUAGES.join(", ")}`,
            });
        }

        const submission = await prisma.submission.create({
            data: {
                userId: typeof userId === "string" && userId ? userId : "1",
                questionId:
                    typeof questionId === "string" && questionId ? questionId : "1",
                code,
                language,
                input: typeof input === "string" ? input : null,
                status: "processing",
            },
        });

        await redisClient.lPush(
            "problems",
            JSON.stringify({
                submissionId: submission.id,
                userId: submission.userId,
                questionId: submission.questionId,
                code: submission.code,
                language: submission.language,
                input: submission.input,
            })
        );

        res.status(201).json({
            message: "processing",
            id: submission.id,
        });
    } catch (error) {
        console.error("Failed to create submission:", error);
        res.status(500).json({ message: "Something went wrong" });
    }
});

app.get("/submission/:id", async (req, res) => {
    try {
        const submission = await prisma.submission.findUnique({
            where: { id: req.params.id },
        });

        if (!submission) {
            return res.status(404).json({ message: "Submission not found" });
        }

        res.json({ submission });
    } catch (error) {
        console.error("Failed to fetch submission:", error);
        res.status(500).json({ message: "Something went wrong" });
    }
});

// Fallback error handler for anything that slips past route-level try/catch.
app.use(
    (
        err: unknown,
        _req: express.Request,
        res: express.Response,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _next: express.NextFunction
    ) => {
        console.error("Unhandled error:", err);
        res.status(500).json({ message: "Internal server error" });
    }
);

app.listen(PORT, () => {
    console.log(`Backend running on port ${PORT}`);
});

process.on("SIGINT", async () => {
    await redisClient.quit();
    await prisma.$disconnect();
    process.exit(0);
});
