-- CreateEnum
CREATE TYPE "BudgetDeliveryState" AS ENUM ('pending', 'preparing', 'sending', 'sent', 'skipped', 'failed', 'unknown');

-- CreateTable
CREATE TABLE "budget_subscription" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "cashboxBudgetId" INTEGER,
    "categoryBudgetId" INTEGER,
    "recipient" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "thresholds" INTEGER[],

    CONSTRAINT "budget_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_threshold" (
    "subscriptionId" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,

    CONSTRAINT "budget_threshold_pkey" PRIMARY KEY ("subscriptionId","threshold")
);

-- CreateTable
CREATE TABLE "budget_delivery" (
    "id" SERIAL NOT NULL,
    "subscriptionId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "levels" INTEGER[],
    "amount" TEXT,
    "spent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" "BudgetDeliveryState" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claim" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "reason" TEXT,

    CONSTRAINT "budget_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "budget_subscription_cashboxBudgetId_enabled_idx" ON "budget_subscription"("cashboxBudgetId", "enabled");

-- CreateIndex
CREATE INDEX "budget_subscription_categoryBudgetId_enabled_idx" ON "budget_subscription"("categoryBudgetId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "budget_subscription_userId_cashboxBudgetId_key" ON "budget_subscription"("userId", "cashboxBudgetId");

-- CreateIndex
CREATE UNIQUE INDEX "budget_subscription_userId_categoryBudgetId_key" ON "budget_subscription"("userId", "categoryBudgetId");

-- CreateIndex
CREATE INDEX "budget_delivery_state_nextAt_idx" ON "budget_delivery"("state", "nextAt");

-- CreateIndex
CREATE INDEX "budget_delivery_state_leaseUntil_idx" ON "budget_delivery"("state", "leaseUntil");

-- AddForeignKey
ALTER TABLE "budget_subscription" ADD CONSTRAINT "budget_subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_subscription" ADD CONSTRAINT "budget_subscription_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_subscription" ADD CONSTRAINT "budget_subscription_cashboxBudgetId_fkey" FOREIGN KEY ("cashboxBudgetId") REFERENCES "cashbox_budget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_subscription" ADD CONSTRAINT "budget_subscription_categoryBudgetId_fkey" FOREIGN KEY ("categoryBudgetId") REFERENCES "category_budget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_threshold" ADD CONSTRAINT "budget_threshold_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "budget_subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_delivery" ADD CONSTRAINT "budget_delivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "budget_subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "budget_subscription"
    ADD CONSTRAINT "one_budget" CHECK (num_nonnulls("cashboxBudgetId", "categoryBudgetId") = 1),
    ADD CONSTRAINT "valid_thresholds" CHECK ("thresholds" IS NOT NULL AND cardinality("thresholds") BETWEEN 1 AND 10 AND 0 < ALL("thresholds") AND 100 >= ALL("thresholds"));
ALTER TABLE "budget_threshold" ADD CHECK ("threshold" BETWEEN 1 AND 100);
