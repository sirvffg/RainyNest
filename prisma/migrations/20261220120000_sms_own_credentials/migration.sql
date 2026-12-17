-- 短信通道独立密钥：不再强制复用邮件通道的 AccessKey / SecretId
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunSmsAccessKeyId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "aliyunSmsAccessKeySecret" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsSecretId" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "tencentSmsSecretKey" TEXT;
