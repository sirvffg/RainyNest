-- 微信公众号自定义分享：JS-SDK 签名所需的开关与公众号凭据
ALTER TABLE "SiteSetting" ADD COLUMN "wechatShareEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "wechatAppId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "wechatAppSecret" TEXT;
