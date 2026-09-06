-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('processing', 'success', 'failure');

-- CreateTable
CREATE TABLE "Submission" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "output" TEXT,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'processing',
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);
