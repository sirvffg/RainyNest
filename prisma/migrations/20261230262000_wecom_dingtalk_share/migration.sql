-- 企业微信 / 钉钉自定义分享：JS-SDK（jwxwork / dingtalk.open）签名所需的开关与凭据
ALTER TABLE "SiteSetting" ADD COLUMN "wecomShareEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "wecomCorpId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "wecomAgentId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "wecomSecret" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN "dingtalkShareEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "dingtalkCorpId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "dingtalkAgentId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "dingtalkAppKey" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "dingtalkAppSecret" TEXT;
