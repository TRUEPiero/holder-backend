CREATE TABLE "category_budget" (
    "id" SERIAL PRIMARY KEY,
    "projectId" INTEGER NOT NULL,
    "categoryId" INTEGER NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL CHECK ("amount" > 0),
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1 CHECK ("version" > 0),
    "createdById" INTEGER NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "updatedById" INTEGER NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CHECK ("startDate" <= "endDate"),
    CHECK ("finishedAt" BETWEEN "startDate" AND "endDate"),
    CONSTRAINT "category_budget_projectId_categoryId_fkey" FOREIGN KEY ("projectId", "categoryId") REFERENCES "category"("projectId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "category_budget_projectId_id_idx" ON "category_budget" ("projectId", "id");
CREATE INDEX "category_budget_projectId_categoryId_startDate_idx" ON "category_budget" ("projectId", "categoryId", "startDate");
