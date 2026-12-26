-- 后台用户操作审计表
CREATE TABLE "UserAuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actorId" TEXT,
    "actorName" TEXT,
    "targetId" TEXT,
    "targetName" TEXT,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "ip" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "UserAuditLog_createdAt_idx" ON "UserAuditLog"("createdAt");
CREATE INDEX "UserAuditLog_targetId_idx" ON "UserAuditLog"("targetId");
CREATE INDEX "UserAuditLog_action_idx" ON "UserAuditLog"("action");
