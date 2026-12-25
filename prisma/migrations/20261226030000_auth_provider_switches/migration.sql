-- 身份认证页各认证方式的独立开关
ALTER TABLE "SiteSetting" ADD COLUMN "enableOAuthGithub" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "enableOAuthGoogle" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "enableOAuthWechat" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "enableOAuth2" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "enableEmailCode" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "enableSmsCode" BOOLEAN NOT NULL DEFAULT true;
