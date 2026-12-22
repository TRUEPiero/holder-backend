-- CreateEnum
CREATE TYPE "OperationStatus" AS ENUM ('pending', 'claimed', 'sending', 'sent', 'skipped', 'failed', 'uncertain');

-- CreateTable
CREATE TABLE "operation_subscription" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipient" TEXT,

    CONSTRAINT "operation_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_delivery" (
    "id" SERIAL NOT NULL,
    "subscriptionId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "transferId" INTEGER NOT NULL,
    "event" TEXT NOT NULL DEFAULT 'posted',
    "channel" TEXT NOT NULL DEFAULT 'telegram',
    "status" "OperationStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "claim" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "operation_subscription_projectId_enabled_idx" ON "operation_subscription"("projectId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "operation_subscription_userId_projectId_key" ON "operation_subscription"("userId", "projectId");

-- CreateIndex
CREATE INDEX "operation_delivery_status_nextAttemptAt_idx" ON "operation_delivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "operation_delivery_status_leaseUntil_idx" ON "operation_delivery"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "operation_delivery_subscriptionId_transferId_event_channel_key" ON "operation_delivery"("subscriptionId", "transferId", "event", "channel");

-- AddForeignKey
ALTER TABLE "operation_subscription" ADD CONSTRAINT "operation_subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_subscription" ADD CONSTRAINT "operation_subscription_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_delivery" ADD CONSTRAINT "operation_delivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "operation_subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operation_delivery" ADD CONSTRAINT "operation_delivery_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "transfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
