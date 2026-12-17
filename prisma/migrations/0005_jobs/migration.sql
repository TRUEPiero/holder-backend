-- CreateTable
CREATE TABLE "job_run" (
    "job" TEXT NOT NULL,
    "period" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "job_run_pkey" PRIMARY KEY ("job","period")
);
