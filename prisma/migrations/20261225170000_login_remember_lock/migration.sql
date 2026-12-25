-- 登录记住账户天数与登录失败锁定时长（分钟）
ALTER TABLE "SiteSetting" ADD COLUMN "rememberMeDays" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "SiteSetting" ADD COLUMN "loginLockMinutes" INTEGER NOT NULL DEFAULT 15;
