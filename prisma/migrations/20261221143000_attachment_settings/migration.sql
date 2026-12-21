-- 附件设置：上传大小上限 / 秒传去重 / 回收站与孤儿附件保留时长（后台「系统 → 附件设置」）

ALTER TABLE "SiteSetting" ADD COLUMN "uploadMaxSizeMb" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "SiteSetting" ADD COLUMN "uploadDedupeEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "attachmentTrashRetentionHours" INTEGER NOT NULL DEFAULT 48;
ALTER TABLE "SiteSetting" ADD COLUMN "attachmentOrphanRetentionHours" INTEGER NOT NULL DEFAULT 24;
