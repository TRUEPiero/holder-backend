-- CreateTable
CREATE TABLE "favorite_transaction" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "cashboxId" INTEGER NOT NULL,
    "categoryId" INTEGER,
    "title" VARCHAR(80) NOT NULL,
    "type" "TransactionType" NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "description" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,

    CONSTRAINT "favorite_transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorite_tag" (
    "projectId" INTEGER NOT NULL,
    "favoriteId" INTEGER NOT NULL,
    "tagId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "favorite_tag_pkey" PRIMARY KEY ("favoriteId","tagId")
);

-- CreateIndex
CREATE INDEX "favorite_transaction_userId_projectId_deletedAt_id_idx" ON "favorite_transaction"("userId", "projectId", "deletedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "favorite_transaction_userId_projectId_createKey_key" ON "favorite_transaction"("userId", "projectId", "createKey");

-- CreateIndex
CREATE UNIQUE INDEX "favorite_transaction_projectId_id_key" ON "favorite_transaction"("projectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "favorite_tag_favoriteId_position_key" ON "favorite_tag"("favoriteId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "cashbox_project_id_id_key" ON "cashbox"("project_id", "id");

-- AddForeignKey
ALTER TABLE "favorite_transaction" ADD CONSTRAINT "favorite_transaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_transaction" ADD CONSTRAINT "favorite_transaction_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_transaction" ADD CONSTRAINT "favorite_transaction_projectId_cashboxId_fkey" FOREIGN KEY ("projectId", "cashboxId") REFERENCES "cashbox"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_transaction" ADD CONSTRAINT "favorite_transaction_projectId_categoryId_fkey" FOREIGN KEY ("projectId", "categoryId") REFERENCES "category"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_tag" ADD CONSTRAINT "favorite_tag_projectId_favoriteId_fkey" FOREIGN KEY ("projectId", "favoriteId") REFERENCES "favorite_transaction"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_tag" ADD CONSTRAINT "favorite_tag_projectId_tagId_fkey" FOREIGN KEY ("projectId", "tagId") REFERENCES "transaction_tag"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
