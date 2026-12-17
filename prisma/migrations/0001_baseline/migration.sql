-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('trial', 'personal', 'enterprise');

-- CreateEnum
CREATE TYPE "SettingType" AS ENUM ('enum', 'string', 'number', 'boolean', 'float');

-- CreateEnum
CREATE TYPE "SettingTarget" AS ENUM ('project', 'cashbox', 'user');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('income', 'expense');

-- CreateEnum
CREATE TYPE "PermissionsEntity" AS ENUM ('project', 'cashbox', 'transaction', 'member', 'settings', 'budget');

-- CreateEnum
CREATE TYPE "PermissionSetting" AS ENUM ('create', 'read', 'update', 'delete', 'invite');

-- CreateTable
CREATE TABLE "user" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'trial',
    "email" TEXT NOT NULL,
    "telegram" TEXT,
    "telegram_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updateAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "register_verify" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "isChecked" BOOLEAN NOT NULL DEFAULT false,
    "verifyToken" TEXT,
    "expiredAt" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "register_verify_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectField" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_member" (
    "id" SERIAL NOT NULL,
    "project_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_role" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_permission" (
    "id" SERIAL NOT NULL,
    "entity" "PermissionsEntity" NOT NULL,
    "setting" "PermissionSetting" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RolePermissions" (
    "permissionId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL,

    CONSTRAINT "RolePermissions_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "project_invite" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "project_id" INTEGER NOT NULL,
    "expiredAt" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_invite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cashbox" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "balance" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "project_id" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cashbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cashbox_budget" (
    "id" SERIAL NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "cashboxId" INTEGER NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cashbox_budget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction" (
    "id" SERIAL NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "description" TEXT,
    "type" "TransactionType" NOT NULL,
    "tag_id" INTEGER,
    "author_id" INTEGER NOT NULL,
    "cashbox_id" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_tag" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer" (
    "id" SERIAL NOT NULL,
    "expenseId" INTEGER,
    "incomeId" INTEGER,
    "cancelExpenseId" INTEGER,
    "cancelIncomeId" INTEGER,
    "createAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelAt" TIMESTAMP(3),

    CONSTRAINT "transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setting_group" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "target" "SettingTarget" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "setting_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setting" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "type" "SettingType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "values" JSONB,
    "value" JSONB,
    "target" "SettingTarget" NOT NULL,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "isDisabled" BOOLEAN NOT NULL DEFAULT false,
    "isTelegram" BOOLEAN NOT NULL DEFAULT false,
    "groupId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSettings" (
    "userId" INTEGER NOT NULL,
    "settingId" INTEGER NOT NULL,
    "value" JSONB,

    CONSTRAINT "UserSettings_pkey" PRIMARY KEY ("userId","settingId")
);

-- CreateTable
CREATE TABLE "ProjectSettings" (
    "projectId" INTEGER NOT NULL,
    "settingId" INTEGER NOT NULL,
    "value" JSONB,

    CONSTRAINT "ProjectSettings_pkey" PRIMARY KEY ("projectId","settingId")
);

-- CreateTable
CREATE TABLE "CashboxSettings" (
    "cashboxId" INTEGER NOT NULL,
    "settingId" INTEGER NOT NULL,
    "value" JSONB,

    CONSTRAINT "CashboxSettings_pkey" PRIMARY KEY ("cashboxId","settingId")
);

-- CreateTable
CREATE TABLE "events" (
    "id" SERIAL NOT NULL,
    "active" BOOLEAN NOT NULL,
    "schelude" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_telegram_key" ON "user"("telegram");

-- CreateIndex
CREATE UNIQUE INDEX "user_telegram_id_key" ON "user"("telegram_id");

-- CreateIndex
CREATE INDEX "user_name_email_idx" ON "user"("name", "email");

-- CreateIndex
CREATE UNIQUE INDEX "register_verify_verifyToken_key" ON "register_verify"("verifyToken");

-- CreateIndex
CREATE INDEX "project_id_owner_id_idx" ON "project"("id", "owner_id");

-- CreateIndex
CREATE INDEX "project_member_id_project_id_user_id_idx" ON "project_member"("id", "project_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_member_project_id_user_id_key" ON "project_member"("project_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_role_name_key" ON "member_role"("name");

-- CreateIndex
CREATE UNIQUE INDEX "project_permission_entity_setting_key" ON "project_permission"("entity", "setting");

-- CreateIndex
CREATE INDEX "cashbox_id_project_id_idx" ON "cashbox"("id", "project_id");

-- CreateIndex
CREATE INDEX "transaction_id_cashbox_id_tag_id_idx" ON "transaction"("id", "cashbox_id", "tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_tag_title_key" ON "transaction_tag"("title");

-- CreateIndex
CREATE INDEX "transaction_tag_title_idx" ON "transaction_tag"("title");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_expenseId_key" ON "transfer"("expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_incomeId_key" ON "transfer"("incomeId");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_cancelExpenseId_key" ON "transfer"("cancelExpenseId");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_cancelIncomeId_key" ON "transfer"("cancelIncomeId");

-- CreateIndex
CREATE INDEX "transfer_incomeId_expenseId_idx" ON "transfer"("incomeId", "expenseId");

-- CreateIndex
CREATE UNIQUE INDEX "setting_code_target_key" ON "setting"("code", "target");

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "member_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermissions" ADD CONSTRAINT "RolePermissions_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "project_permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermissions" ADD CONSTRAINT "RolePermissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "member_role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbox" ADD CONSTRAINT "cashbox_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashbox_budget" ADD CONSTRAINT "cashbox_budget_cashboxId_fkey" FOREIGN KEY ("cashboxId") REFERENCES "cashbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "transaction_tag"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction" ADD CONSTRAINT "transaction_cashbox_id_fkey" FOREIGN KEY ("cashbox_id") REFERENCES "cashbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_incomeId_fkey" FOREIGN KEY ("incomeId") REFERENCES "transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_cancelExpenseId_fkey" FOREIGN KEY ("cancelExpenseId") REFERENCES "transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer" ADD CONSTRAINT "transfer_cancelIncomeId_fkey" FOREIGN KEY ("cancelIncomeId") REFERENCES "transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "setting" ADD CONSTRAINT "setting_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "setting_group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSettings" ADD CONSTRAINT "UserSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSettings" ADD CONSTRAINT "UserSettings_settingId_fkey" FOREIGN KEY ("settingId") REFERENCES "setting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectSettings" ADD CONSTRAINT "ProjectSettings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectSettings" ADD CONSTRAINT "ProjectSettings_settingId_fkey" FOREIGN KEY ("settingId") REFERENCES "setting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashboxSettings" ADD CONSTRAINT "CashboxSettings_cashboxId_fkey" FOREIGN KEY ("cashboxId") REFERENCES "cashbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashboxSettings" ADD CONSTRAINT "CashboxSettings_settingId_fkey" FOREIGN KEY ("settingId") REFERENCES "setting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
