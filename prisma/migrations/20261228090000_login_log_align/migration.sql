-- AlterTable
ALTER TABLE "LoginLog" ADD COLUMN "success" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "LoginLog" ADD COLUMN "reason" TEXT;
