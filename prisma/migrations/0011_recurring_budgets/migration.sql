-- CreateEnum
CREATE TYPE "BudgetFrequency" AS ENUM ('week', 'month', 'quarter', 'year');

-- CreateEnum
CREATE TYPE "BudgetMode" AS ENUM ('calendar', 'anchor');

-- AlterTable
ALTER TABLE "cashbox_budget" ADD COLUMN     "finishedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "budget_schedule" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "cashboxId" INTEGER,
    "categoryId" INTEGER,
    "sourceCashboxId" INTEGER,
    "sourceCategoryId" INTEGER,
    "creatorId" INTEGER NOT NULL,
    "executorId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "baseAmount" DECIMAL(65,30) NOT NULL,
    "carryEnabled" BOOLEAN NOT NULL,
    "carryCap" DECIMAL(65,30),
    "frequency" "BudgetFrequency" NOT NULL,
    "mode" "BudgetMode" NOT NULL,
    "anchor" TIMESTAMP(3) NOT NULL,
    "firstStart" TIMESTAMP(3) NOT NULL,
    "nextStart" TIMESTAMP(3) NOT NULL,
    "resetCarry" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3),

    CONSTRAINT "budget_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_run" (
    "id" SERIAL NOT NULL,
    "scheduleId" INTEGER NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "calculatedAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL,
    "sourceBudgetId" INTEGER,
    "cashboxBudgetId" INTEGER,
    "categoryBudgetId" INTEGER,
    "snapshot" JSONB NOT NULL,
    "reason" TEXT,

    CONSTRAINT "budget_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_conflict" (
    "runId" INTEGER NOT NULL,
    "state" "BudgetDeliveryState" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "token" TEXT,

    CONSTRAINT "budget_conflict_pkey" PRIMARY KEY ("runId")
);

-- CreateTable
CREATE TABLE "budget_consent" (
    "scheduleId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "recipient" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "budget_consent_pkey" PRIMARY KEY ("scheduleId","userId")
);

-- CreateIndex
CREATE INDEX "budget_schedule_enabled_nextStart_id_idx" ON "budget_schedule"("enabled", "nextStart", "id");

-- CreateIndex
CREATE UNIQUE INDEX "budget_schedule_projectId_creatorId_key_key" ON "budget_schedule"("projectId", "creatorId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "budget_run_cashboxBudgetId_key" ON "budget_run"("cashboxBudgetId");

-- CreateIndex
CREATE UNIQUE INDEX "budget_run_categoryBudgetId_key" ON "budget_run"("categoryBudgetId");

-- CreateIndex
CREATE UNIQUE INDEX "budget_run_scheduleId_periodStart_key" ON "budget_run"("scheduleId", "periodStart");

-- CreateIndex
CREATE INDEX "budget_conflict_state_nextAt_idx" ON "budget_conflict"("state", "nextAt");

-- CreateIndex
CREATE INDEX "budget_consent_userId_enabled_idx" ON "budget_consent"("userId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "cashbox_budget_cashboxId_id_key" ON "cashbox_budget"("cashboxId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "category_budget_projectId_categoryId_id_key" ON "category_budget"("projectId", "categoryId", "id");

-- AddForeignKey
ALTER TABLE "budget_schedule" ADD CONSTRAINT "budget_schedule_projectId_cashboxId_fkey" FOREIGN KEY ("projectId", "cashboxId") REFERENCES "cashbox"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_schedule" ADD CONSTRAINT "budget_schedule_cashboxId_sourceCashboxId_fkey" FOREIGN KEY ("cashboxId", "sourceCashboxId") REFERENCES "cashbox_budget"("cashboxId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_schedule" ADD CONSTRAINT "budget_schedule_projectId_categoryId_sourceCategoryId_fkey" FOREIGN KEY ("projectId", "categoryId", "sourceCategoryId") REFERENCES "category_budget"("projectId", "categoryId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_schedule" ADD CONSTRAINT "budget_schedule_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_schedule" ADD CONSTRAINT "budget_schedule_executorId_fkey" FOREIGN KEY ("executorId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_run" ADD CONSTRAINT "budget_run_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "budget_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_run" ADD CONSTRAINT "budget_run_cashboxBudgetId_fkey" FOREIGN KEY ("cashboxBudgetId") REFERENCES "cashbox_budget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_run" ADD CONSTRAINT "budget_run_categoryBudgetId_fkey" FOREIGN KEY ("categoryBudgetId") REFERENCES "category_budget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_conflict" ADD CONSTRAINT "budget_conflict_runId_fkey" FOREIGN KEY ("runId") REFERENCES "budget_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_consent" ADD CONSTRAINT "budget_consent_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "budget_schedule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_consent" ADD CONSTRAINT "budget_consent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE budget_schedule ADD CHECK (
    ("cashboxId" IS NOT NULL AND "sourceCashboxId" IS NOT NULL AND "categoryId" IS NULL AND "sourceCategoryId" IS NULL)
 OR ("cashboxId" IS NULL AND "sourceCashboxId" IS NULL AND "categoryId" IS NOT NULL AND "sourceCategoryId" IS NOT NULL)
), ADD CHECK ("baseAmount" > 0 AND ("carryCap" IS NULL OR ("carryEnabled" AND "carryCap" > 0)));

CREATE UNIQUE INDEX one_active_cashbox_schedule ON budget_schedule ("cashboxId") WHERE enabled;
CREATE UNIQUE INDEX one_active_category_schedule ON budget_schedule ("categoryId") WHERE enabled;
ALTER TABLE budget_run ADD CHECK (num_nonnulls("cashboxBudgetId", "categoryBudgetId", reason) = 1);
