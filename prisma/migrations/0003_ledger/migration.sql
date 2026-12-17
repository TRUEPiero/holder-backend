-- DropForeignKey
ALTER TABLE "project" DROP CONSTRAINT "project_owner_id_fkey";

-- DropForeignKey
ALTER TABLE "cashbox" DROP CONSTRAINT "cashbox_project_id_fkey";

-- DropForeignKey
ALTER TABLE "cashbox_budget" DROP CONSTRAINT "cashbox_budget_cashboxId_fkey";

-- DropForeignKey
ALTER TABLE "transaction" DROP CONSTRAINT "transaction_author_id_fkey";

-- DropForeignKey
ALTER TABLE "transaction" DROP CONSTRAINT "transaction_cashbox_id_fkey";

-- AlterTable
ALTER TABLE "project" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "cashbox" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ledger_request" (
    "authorId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_request_pkey" PRIMARY KEY ("authorId","key")
);

-- CreateTable
CREATE TABLE "balance_event" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "cashboxId" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" TEXT NOT NULL DEFAULT 'pending',

    CONSTRAINT "balance_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ledger_request_expiresAt_idx" ON "ledger_request"("expiresAt");

-- CreateIndex
CREATE INDEX "balance_event_state_nextAt_idx" ON "balance_event"("state", "nextAt");

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbox" ADD CONSTRAINT "cashbox_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbox_budget" ADD CONSTRAINT "cashbox_budget_cashboxId_fkey" FOREIGN KEY ("cashboxId") REFERENCES "cashbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_cashbox_id_fkey" FOREIGN KEY ("cashbox_id") REFERENCES "cashbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
