-- 通用 OAuth2 登录配置
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2Name" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2ClientId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2ClientSecret" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2AuthorizeUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2TokenUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2UserInfoUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "oauth2Scope" TEXT;
