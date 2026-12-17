-- 人机验证：场景独立开关与字符大小写设置
ALTER TABLE "SiteSetting" ADD COLUMN "captchaCaseSensitive" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyCaptchaEnabled" BOOLEAN NOT NULL DEFAULT true;
