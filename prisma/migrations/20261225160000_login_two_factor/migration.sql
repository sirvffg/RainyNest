-- 登录双重验证开关（默认关闭）
ALTER TABLE "SiteSetting" ADD COLUMN "loginTwoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
