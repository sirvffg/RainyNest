-- AlterTable：访问日志标记机器人（明细保留，PV / UV / 聚合统计排除）
ALTER TABLE "PageView" ADD COLUMN "isBot" BOOLEAN NOT NULL DEFAULT false;

-- 统计查询固定按 (来源, 是否机器人, 时间) 过滤，索引同步调整
DROP INDEX IF EXISTS "PageView_scope_createdAt_idx";
CREATE INDEX "PageView_scope_isBot_createdAt_idx" ON "PageView"("scope", "isBot", "createdAt");

-- AlterTable：日聚合增加登录访客数（uv 按会话去重，loginUv 按登录用户去重）
ALTER TABLE "DailyStat" ADD COLUMN "loginUv" INTEGER NOT NULL DEFAULT 0;

-- 登录记录按用户名 / IP 前缀检索，补索引
CREATE INDEX IF NOT EXISTS "LoginLog_username_idx" ON "LoginLog"("username");
CREATE INDEX IF NOT EXISTS "LoginLog_ip_idx" ON "LoginLog"("ip");

-- CreateTable：全站累计路径统计（原始日志只留 30 天，累计值落这里）
CREATE TABLE IF NOT EXISTS "PathStat" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "path" TEXT NOT NULL,
    "pv" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "PathStat_path_key" ON "PathStat"("path");
