-- CreateTable
CREATE TABLE "assistant_rule_set" (
    "projectId" INTEGER NOT NULL,
    "activeVersion" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "assistant_rule_set_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "assistant_rule_draft" (
    "id" TEXT NOT NULL,
    "projectId" INTEGER NOT NULL,
    "editorId" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "baseVersion" INTEGER NOT NULL,
    "engineVersion" INTEGER NOT NULL,
    "restoredFrom" INTEGER,
    "payload" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_rule_draft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_rule_preview" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "from" TIMESTAMP(3) NOT NULL,
    "to" TIMESTAMP(3) NOT NULL,
    "noData" BOOLEAN NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_rule_preview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_rule_version" (
    "projectId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "engineVersion" INTEGER NOT NULL,
    "authorId" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "restoredFrom" INTEGER,
    "digest" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_rule_version_pkey" PRIMARY KEY ("projectId","version")
);

-- CreateIndex
CREATE INDEX "assistant_rule_draft_updatedAt_idx" ON "assistant_rule_draft"("updatedAt");

-- CreateIndex
CREATE INDEX "assistant_rule_draft_projectId_editorId_idx" ON "assistant_rule_draft"("projectId", "editorId");

-- CreateIndex
CREATE INDEX "assistant_rule_preview_draftId_revision_idx" ON "assistant_rule_preview"("draftId", "revision");

-- CreateIndex
CREATE INDEX "assistant_rule_preview_expiresAt_idx" ON "assistant_rule_preview"("expiresAt");

-- AddForeignKey
ALTER TABLE "assistant_rule_set" ADD CONSTRAINT "assistant_rule_set_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_rule_draft" ADD CONSTRAINT "assistant_rule_draft_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "assistant_rule_set"("projectId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_rule_preview" ADD CONSTRAINT "assistant_rule_preview_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "assistant_rule_draft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_rule_version" ADD CONSTRAINT "assistant_rule_version_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "assistant_rule_set"("projectId") ON DELETE CASCADE ON UPDATE CASCADE;
