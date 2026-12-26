-- 各第三方 OAuth2 登录方式的登录二次验证开关（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "oauthGithubRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthGoogleRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthWechatRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthWechatMpRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthWecomRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthWecomThirdRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthQqRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthDingtalkRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthFeishuRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthBaiduRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthWeiboRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "oauthAliyunRequireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
