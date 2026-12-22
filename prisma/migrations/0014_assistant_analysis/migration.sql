-- AlterTable
ALTER TABLE "assistant_project_preference" ADD COLUMN     "lastFullAt" TIMESTAMP(3),
ADD COLUMN     "lastRiskAt" TIMESTAMP(3),
ADD COLUMN     "ruleVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "assistant_run" (
    "id" TEXT NOT NULL,
    "profileId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "personalRevision" INTEGER NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "slot" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "leaseUntil" TIMESTAMP(3),
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "asOf" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "assistant_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_snapshot" (
    "runId" TEXT NOT NULL,
    "dataThrough" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "assistant_snapshot_pkey" PRIMARY KEY ("runId")
);

-- CreateTable
CREATE TABLE "assistant_insight" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "categoryId" INTEGER,
    "evidence" JSONB NOT NULL,

    CONSTRAINT "assistant_insight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_card" (
    "id" TEXT NOT NULL,
    "profileId" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "insightId" TEXT,
    "topic" TEXT NOT NULL,
    "categoryId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'new',
    "version" INTEGER NOT NULL DEFAULT 1,
    "score" DECIMAL(65,30) NOT NULL,
    "scoreParts" JSONB NOT NULL,
    "variants" JSONB NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,
    "wakeAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_card_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_feedback" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_outcome" (
    "cardId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "baseline" JSONB NOT NULL,
    "result" JSONB,
    "dueAt" TIMESTAMP(3),

    CONSTRAINT "assistant_outcome_pkey" PRIMARY KEY ("cardId")
);

-- CreateTable
CREATE TABLE "assistant_command" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "route" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_command_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_erasure" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_erasure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_run_status_leaseUntil_asOf_idx" ON "assistant_run"("status", "leaseUntil", "asOf");

-- CreateIndex
CREATE INDEX "assistant_run_profileId_asOf_idx" ON "assistant_run"("profileId", "asOf");

-- CreateIndex
CREATE INDEX "assistant_run_expiresAt_idx" ON "assistant_run"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_run_profileId_kind_slot_revision_personalRevision_key" ON "assistant_run"("profileId", "kind", "slot", "revision", "personalRevision", "ruleVersion");

-- CreateIndex
CREATE INDEX "assistant_insight_runId_code_categoryId_id_idx" ON "assistant_insight"("runId", "code", "categoryId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_insight_runId_fingerprint_key" ON "assistant_insight"("runId", "fingerprint");

-- CreateIndex
CREATE INDEX "assistant_card_profileId_status_asOf_id_idx" ON "assistant_card"("profileId", "status", "asOf", "id");

-- CreateIndex
CREATE INDEX "assistant_card_expiresAt_idx" ON "assistant_card"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_card_profileId_fingerprint_key" ON "assistant_card"("profileId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_feedback_cardId_version_key" ON "assistant_feedback"("cardId", "version");

-- CreateIndex
CREATE INDEX "assistant_outcome_status_dueAt_idx" ON "assistant_outcome"("status", "dueAt");

-- CreateIndex
CREATE INDEX "assistant_command_expiresAt_idx" ON "assistant_command"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_command_userId_projectId_route_keyHash_key" ON "assistant_command"("userId", "projectId", "route", "keyHash");

-- CreateIndex
CREATE INDEX "assistant_erasure_userId_projectId_createdAt_idx" ON "assistant_erasure"("userId", "projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "assistant_run" ADD CONSTRAINT "assistant_run_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "assistant_project_preference"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_snapshot" ADD CONSTRAINT "assistant_snapshot_runId_fkey" FOREIGN KEY ("runId") REFERENCES "assistant_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_insight" ADD CONSTRAINT "assistant_insight_runId_fkey" FOREIGN KEY ("runId") REFERENCES "assistant_snapshot"("runId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_card" ADD CONSTRAINT "assistant_card_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "assistant_project_preference"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_card" ADD CONSTRAINT "assistant_card_insightId_fkey" FOREIGN KEY ("insightId") REFERENCES "assistant_insight"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_feedback" ADD CONSTRAINT "assistant_feedback_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "assistant_card"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_outcome" ADD CONSTRAINT "assistant_outcome_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "assistant_card"("id") ON DELETE CASCADE ON UPDATE CASCADE;
