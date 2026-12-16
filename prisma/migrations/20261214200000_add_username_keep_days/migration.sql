-- 站点设置：用户名历史保留天数（默认 10 天，0 表示永久保留）
ALTER TABLE "SiteSetting" ADD COLUMN "usernameHistoryKeepDays" INTEGER NOT NULL DEFAULT 10;
