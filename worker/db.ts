import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "./generated/prisma/client";

if (!process.env.DATABASE_URL) {
    throw new Error(
        "DATABASE_URL is not set. Copy .env.example to .env and configure it."
    );
}

export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.PG_POOL_MAX) || 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});


pool.on("error", (err) => {
    console.error("Postgres pool error:", err.message);
});

const adapter = new PrismaPg(pool);

export const prisma = new PrismaClient({
    adapter,
});
