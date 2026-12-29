-- 账号封禁到期时间：为空表示永久封禁，到期后自动视为未封禁
ALTER TABLE "User" ADD COLUMN "banExpiresAt" DATETIME;

-- 封禁操作日志：解封会清空 User 上的封禁字段，历史在这里追溯
CREATE TABLE "BanLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "targetName" TEXT,
    "reason" TEXT,
    "operatorId" TEXT,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "BanLog_createdAt_idx" ON "BanLog"("createdAt");
CREATE INDEX "BanLog_target_targetType_idx" ON "BanLog"("target", "targetType");

-- 已有封禁记录默认按永久处理，无需回填
