-- 友链 RSS：条件请求验证器与失败退避计数
ALTER TABLE "Link" ADD COLUMN "rssEtag" TEXT;
ALTER TABLE "Link" ADD COLUMN "rssLastModified" TEXT;
ALTER TABLE "Link" ADD COLUMN "rssFailureCount" INTEGER NOT NULL DEFAULT 0;
