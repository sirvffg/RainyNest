-- 通知分页：邮件与短信各自的总开关
ALTER TABLE "SiteSetting" ADD COLUMN "mailEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "smsEnabled" BOOLEAN NOT NULL DEFAULT false;
