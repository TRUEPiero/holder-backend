-- AlterTable
ALTER TABLE "assistant_rule_set" ADD COLUMN     "activeProfileId" TEXT NOT NULL DEFAULT 'system',
ADD COLUMN     "lastVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "assistant_rule_draft" ADD COLUMN     "activeRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "legacy" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "name" TEXT NOT NULL DEFAULT 'Черновик',
ADD COLUMN     "profileId" TEXT NOT NULL DEFAULT 'system',
ADD COLUMN     "profileRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "assistant_rule_profile" (
    "projectId" INTEGER NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_rule_profile_pkey" PRIMARY KEY ("projectId","id")
);

-- CreateTable
CREATE TABLE "assistant_rule_content" (
    "projectId" INTEGER NOT NULL,
    "engineVersion" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "assistant_rule_content_pkey" PRIMARY KEY ("projectId","engineVersion","fingerprint")
);

-- CreateTable
CREATE TABLE "assistant_rule_event" (
    "id" TEXT NOT NULL,
    "projectId" INTEGER NOT NULL,
    "profileId" TEXT NOT NULL,
    "authorId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "fromVersion" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_rule_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistant_rule_profile_projectId_archived_updatedAt_id_idx" ON "assistant_rule_profile"("projectId", "archived", "updatedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_rule_profile_projectId_normalized_key" ON "assistant_rule_profile"("projectId", "normalized");

-- CreateIndex
CREATE INDEX "assistant_rule_event_projectId_createdAt_id_idx" ON "assistant_rule_event"("projectId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "assistant_rule_event_projectId_profileId_version_idx" ON "assistant_rule_event"("projectId", "profileId", "version");

-- CreateIndex
CREATE INDEX "assistant_rule_draft_projectId_updatedAt_id_idx" ON "assistant_rule_draft"("projectId", "updatedAt", "id");

-- AddForeignKey
ALTER TABLE "assistant_rule_profile" ADD CONSTRAINT "assistant_rule_profile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "assistant_rule_set"("projectId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_rule_content" ADD CONSTRAINT "assistant_rule_content_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "assistant_rule_set"("projectId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_rule_event" ADD CONSTRAINT "assistant_rule_event_projectId_profileId_fkey" FOREIGN KEY ("projectId", "profileId") REFERENCES "assistant_rule_profile"("projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
