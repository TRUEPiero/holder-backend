BEGIN;
-- AlterTable
ALTER TABLE "transaction" ADD COLUMN     "categoryId" INTEGER,
ADD COLUMN     "classificationVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "extraTagSetId" INTEGER;

-- CreateTable
CREATE TABLE "category" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "parentId" INTEGER,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tag_set" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,

    CONSTRAINT "tag_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tag_set_member" (
    "projectId" INTEGER NOT NULL,
    "setId" INTEGER NOT NULL,
    "tagId" INTEGER NOT NULL,

    CONSTRAINT "tag_set_member_pkey" PRIMARY KEY ("setId","tagId")
);

-- CreateIndex
CREATE UNIQUE INDEX "category_projectId_id_key" ON "category"("projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "category_projectId_parentId_title_key" ON "category"("projectId", "parentId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "tag_set_projectId_id_key" ON "tag_set"("projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tag_set_projectId_key_key" ON "tag_set"("projectId", "key");

-- CreateIndex
CREATE INDEX "tag_set_member_projectId_tagId_idx" ON "tag_set_member"("projectId", "tagId");

-- CreateIndex
CREATE INDEX "transaction_categoryId_idx" ON "transaction"("categoryId");

-- CreateIndex
CREATE INDEX "transaction_extraTagSetId_idx" ON "transaction"("extraTagSetId");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_tag_projectId_id_key" ON "transaction_tag"("projectId", "id");

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_extraTagSetId_fkey" FOREIGN KEY ("extraTagSetId") REFERENCES "tag_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_projectId_parentId_fkey" FOREIGN KEY ("projectId", "parentId") REFERENCES "category"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tag_set" ADD CONSTRAINT "tag_set_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tag_set_member" ADD CONSTRAINT "tag_set_member_projectId_setId_fkey" FOREIGN KEY ("projectId", "setId") REFERENCES "tag_set"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tag_set_member" ADD CONSTRAINT "tag_set_member_projectId_tagId_fkey" FOREIGN KEY ("projectId", "tagId") REFERENCES "transaction_tag"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PostgreSQL normally treats two null parent IDs as distinct.
CREATE UNIQUE INDEX "category_root_title" ON "category"("projectId", "title") WHERE "parentId" IS NULL;
COMMIT;
