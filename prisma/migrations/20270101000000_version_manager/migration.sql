-- 版本管理器：加密版本封印与升级包签名密钥
ALTER TABLE "SiteSetting" ADD COLUMN "versionSeal" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "upgradeKey" TEXT;
