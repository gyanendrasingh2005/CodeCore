import type { NextFunction, Request, Response } from "express";
import { LIMITS } from "../config.ts";
import { redisClient } from "../lib/redis.ts";

interface RateLimitResult {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
}

async function checkSubmissionRateLimit(ip: string): Promise<RateLimitResult> {
    const key = `ratelimit:submit:${ip}`;
    try {
        const count = await redisClient.incr(key);
        if (count === 1) {
            await redisClient.expire(key, LIMITS.rateLimitWindowSec);
        }
        const ttl = await redisClient.ttl(key);
        const retryAfterSec = ttl > 0 ? ttl : LIMITS.rateLimitWindowSec;
        return {
            allowed: count <= LIMITS.rateLimitMax,
            remaining: Math.max(0, LIMITS.rateLimitMax - count),
            retryAfterSec,
        };
    } catch (err) {
        // Fail open if Redis is briefly unavailable; the enqueue step returns 503.
        console.warn("Rate limiter unavailable:", err instanceof Error ? err.message : err);
        return { allowed: true, remaining: LIMITS.rateLimitMax, retryAfterSec: 0 };
    }
}

export async function submissionRateLimiter(
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> {
    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const rate = await checkSubmissionRateLimit(clientIp);

    res.setHeader("X-RateLimit-Limit", String(LIMITS.rateLimitMax));
    res.setHeader("X-RateLimit-Remaining", String(rate.remaining));

    if (!rate.allowed) {
        res.setHeader("Retry-After", String(rate.retryAfterSec));
        res.status(429).json({
            message: `Too many submissions. Please wait ${rate.retryAfterSec}s before trying again.`,
        });
        return;
    }

    next();
}
