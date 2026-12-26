-- 全站评论总开关（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "commentsEnabled" BOOLEAN NOT NULL DEFAULT true;
