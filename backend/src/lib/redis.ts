import { createClient } from "redis";
import { REDIS_URL } from "../config.ts";

export const redisClient = createClient({
    ...(REDIS_URL ? { url: REDIS_URL } : {}),
    socket: {
        reconnectStrategy: (retries) => Math.min(retries * 200, 5_000),
    },
});

redisClient.on("error", (err) => {
    console.error("Redis client error:", err.message);
});

redisClient.on("reconnecting", () => {
    console.warn("Redis client reconnecting...");
});

redisClient.on("ready", () => {
    console.log("Redis client ready");
});
