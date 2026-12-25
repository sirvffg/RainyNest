-- 后台新增 Authenticator 验证器登录开关（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "enableAuthenticator" BOOLEAN NOT NULL DEFAULT true;
