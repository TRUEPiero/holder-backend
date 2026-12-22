-- CreateTable
CREATE TABLE "assistant_preference" (
    "userId" INTEGER NOT NULL,
    "zone" TEXT NOT NULL DEFAULT 'UTC',
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "quietStart" TEXT NOT NULL DEFAULT '22:00',
    "quietEnd" TEXT NOT NULL DEFAULT '08:00',
    "dailyLimit" INTEGER NOT NULL DEFAULT 2,
    "hideAmounts" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "assistant_preference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "assistant_project_preference" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "strategy" TEXT NOT NULL DEFAULT 'control',
    "allowedTopics" TEXT[],
    "excludedCategoryIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "weeklyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "weeklyDay" INTEGER NOT NULL DEFAULT 1,
    "weeklyTime" TEXT NOT NULL DEFAULT '09:00',
    "urgentTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recipient" TEXT,
    "nextRunAt" TIMESTAMP(3),

    CONSTRAINT "assistant_project_preference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_project_preference_enabled_nextRunAt_id_idx" ON "assistant_project_preference"("enabled", "nextRunAt", "id");

-- CreateIndex
CREATE INDEX "assistant_project_preference_projectId_userId_idx" ON "assistant_project_preference"("projectId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_project_preference_userId_projectId_key" ON "assistant_project_preference"("userId", "projectId");

-- AddForeignKey
ALTER TABLE "assistant_preference" ADD CONSTRAINT "assistant_preference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_project_preference" ADD CONSTRAINT "assistant_project_preference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_project_preference" ADD CONSTRAINT "assistant_project_preference_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
