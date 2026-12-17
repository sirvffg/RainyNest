-- 邮件通道扩展阿里云/腾讯云 + 短信通道与联系方式短信验证
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunAccessKeyId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunAccessKeySecret" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunMailAccount" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunSmsSignName" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunSmsTemplateCode" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunSmsNotifyTemplate" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN "tencentSecretId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSecretKey" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentMailFrom" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentRegion" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsSdkAppId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsSign" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsTemplateId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsNotifyTemplate" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN "smsProvider" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "SiteSetting" ADD COLUMN "smsNotifyEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "adminPhone" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyPhoneField" TEXT NOT NULL DEFAULT 'hidden';
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyContactVerify" TEXT NOT NULL DEFAULT 'none';

-- 旧的邮箱验证开关迁移到新的联系方式验证方式
UPDATE "SiteSetting" SET "linkApplyContactVerify" = 'email' WHERE "linkApplyEmailVerify" = 1;

ALTER TABLE "LinkApplication" ADD COLUMN "phone" TEXT;
ALTER TABLE "LinkApplication" ADD COLUMN "phoneVerified" BOOLEAN NOT NULL DEFAULT false;
