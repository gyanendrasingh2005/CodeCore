import { prisma } from "../../db.ts";
import { QUEUE_KEYS } from "../config.ts";
import { redisClient } from "../lib/redis.ts";
import type { ValidatedSubmissionInput } from "../validators/submission.ts";

export class QueueUnavailableError extends Error {
    constructor() {
        super("Execution queue unavailable");
        this.name = "QueueUnavailableError";
    }
}

export async function createAndEnqueueSubmission(data: ValidatedSubmissionInput) {
    const submission = await prisma.submission.create({
        data: {
            userId: data.userId,
            questionId: data.questionId,
            code: data.code,
            language: data.language,
            input: data.input,
            expectedOutput: data.expectedOutput,
            timeLimitMs: data.timeLimitMs,
            memoryLimitMb: data.memoryLimitMb,
            sanitizerEnabled: data.enableSanitizers,
            status: "processing",
        },
    });

    try {
        await redisClient.lPush(
            QUEUE_KEYS.waiting,
            JSON.stringify({
                submissionId: submission.id,
                userId: submission.userId,
                questionId: submission.questionId,
                code: submission.code,
                language: submission.language,
                input: submission.input,
                expectedOutput: data.expectedOutput,
                testCases: data.testCases,
                timeLimitMs: data.timeLimitMs,
                memoryLimitMb: data.memoryLimitMb,
                enableSanitizers: data.enableSanitizers,
                strictInput: data.strictInput,
                attempts: 0,
                enqueuedAt: new Date().toISOString(),
            })
        );
    } catch (queueError) {
        console.error("Failed to enqueue submission:", queueError);
        await prisma.submission
            .update({
                where: { id: submission.id },
                data: {
                    status: "failure",
                    verdict: "Internal Execution Error",
                    output: "Failed to enqueue submission. Please try again.",
                },
            })
            .catch((dbErr: unknown) => {
                console.error("Failed to mark unqueued submission failed:", dbErr);
            });
        throw new QueueUnavailableError();
    }

    return submission;
}

export function findSubmissionById(id: string) {
    return prisma.submission.findUnique({ where: { id } });
}
