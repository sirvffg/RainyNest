-- 防盗链配置：后台开关 + 豁免域名列表
ALTER TABLE "SiteSetting" ADD COLUMN "hotlinkProtectionEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "hotlinkAllowlist" TEXT;
