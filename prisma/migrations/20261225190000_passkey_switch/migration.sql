-- 后台新增通行密钥登录开关（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "enablePasskey" BOOLEAN NOT NULL DEFAULT true;
