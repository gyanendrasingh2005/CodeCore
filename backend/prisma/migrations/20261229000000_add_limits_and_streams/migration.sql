-- AlterEnum
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'memory_limit_exceeded';
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'output_limit_exceeded';
ALTER TYPE "SubmissionStatus" ADD VALUE IF NOT EXISTS 'non_zero_exit';

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "stdout" TEXT;
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "stderr" TEXT;
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "exitCode" INTEGER;
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "signal" TEXT;
