-- AlterTable
ALTER TABLE "user" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "confirmation" (
    "id" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "confirmation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "confirmation_limit" (
    "bucket" TEXT NOT NULL,
    "sent" TIMESTAMP(3)[],

    CONSTRAINT "confirmation_limit_pkey" PRIMARY KEY ("bucket")
);
