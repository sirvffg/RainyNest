-- 附件生命周期：内容哈希去重 / 回收站 / 删除失败退避重试

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN "hash" TEXT;
ALTER TABLE "Attachment" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "Attachment" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "Attachment" ADD COLUMN "deleteAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Attachment" ADD COLUMN "nextRetryAt" DATETIME;

-- CreateIndex
CREATE INDEX "Attachment_hash_idx" ON "Attachment"("hash");

-- CreateIndex
CREATE INDEX "Attachment_status_idx" ON "Attachment"("status");
