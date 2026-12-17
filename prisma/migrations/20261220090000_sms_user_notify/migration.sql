-- 短信通知扩展：注册需手机验证、用户通知发短信
ALTER TABLE "SiteSetting" ADD COLUMN "smsUserNotifyEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "registerRequirePhone" BOOLEAN NOT NULL DEFAULT false;
