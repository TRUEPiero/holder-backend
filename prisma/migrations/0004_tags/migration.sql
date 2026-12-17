BEGIN;
LOCK TABLE "transaction", transaction_tag IN SHARE ROW EXCLUSIVE MODE;
-- DropIndex
DROP INDEX "transaction_tag_title_key";

-- AlterTable
ALTER TABLE "transaction_tag" ADD COLUMN     "legacyId" INTEGER,
ADD COLUMN     "projectId" INTEGER;

-- CreateIndex
CREATE INDEX "transaction_cashbox_id_createdAt_id_idx" ON "transaction"("cashbox_id", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_tag_projectId_title_key" ON "transaction_tag"("projectId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_tag_projectId_legacyId_key" ON "transaction_tag"("projectId", "legacyId");

-- AddForeignKey
ALTER TABLE "transaction_tag" ADD CONSTRAINT "transaction_tag_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep the source rows for restoration. Only project-owned copies are visible.
INSERT INTO transaction_tag ("projectId","legacyId",title,"createdAt")
SELECT DISTINCT c.project_id,g.id,g.title,g."createdAt"
FROM "transaction" t JOIN cashbox c ON c.id=t.cashbox_id JOIN transaction_tag g ON g.id=t.tag_id;

UPDATE "transaction" t SET tag_id=g.id
FROM cashbox c JOIN transaction_tag g ON g."projectId"=c.project_id
WHERE c.id=t.cashbox_id AND t.tag_id=g."legacyId";

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM "transaction" t JOIN cashbox c ON c.id=t.cashbox_id
        JOIN transaction_tag g ON g.id=t.tag_id WHERE g."projectId" IS DISTINCT FROM c.project_id)
    THEN RAISE EXCEPTION 'Tag migration mismatch'; END IF;
END $$;
COMMIT;
