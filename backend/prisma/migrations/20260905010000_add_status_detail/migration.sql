-- AlterEnum
-- Postgres requires each new enum value to be added in its own statement,
-- and (per Postgres docs) a new value cannot be used in the same
-- transaction that adds it. This migration only adds values — nothing in
-- this same migration reads/writes rows using them — so it is safe for
-- `prisma migrate deploy` to run as-is; the app only starts using these
-- values after this migration has fully committed.
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'compile_error';
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'runtime_error';
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'time_limit_exceeded';
