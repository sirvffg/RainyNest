-- 邮件发送通道：支持 SMTP 与 HTTP API 两种发件方式
ALTER TABLE "SiteSetting" ADD COLUMN "mailProvider" TEXT NOT NULL DEFAULT 'smtp';
ALTER TABLE "SiteSetting" ADD COLUMN "mailApiUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "mailApiKey" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "mailApiFrom" TEXT;
