-- 上传病毒扫描：后台可配置 ClamAV（环境变量作为兜底）

ALTER TABLE "SiteSetting" ADD COLUMN "virusScanEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "virusScanHost" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "virusScanPort" INTEGER NOT NULL DEFAULT 3310;
ALTER TABLE "SiteSetting" ADD COLUMN "virusScanRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "virusScanTimeoutMs" INTEGER NOT NULL DEFAULT 10000;
