-- 后台访问独立成表：PageView 只保留前台访问
-- 历史 scope = 'console' 的明细整体搬到 ConsoleView，并从 PageView 删除

CREATE TABLE "ConsoleView" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "path" TEXT NOT NULL,
    "userId" TEXT,
    "sessionId" TEXT,
    "referer" TEXT,
    "userAgent" TEXT,
    "ip" TEXT,
    "location" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "ConsoleView_createdAt_idx" ON "ConsoleView"("createdAt");
CREATE INDEX "ConsoleView_userId_idx" ON "ConsoleView"("userId");
CREATE INDEX "ConsoleView_path_idx" ON "ConsoleView"("path");

INSERT INTO "ConsoleView" ("id", "path", "userId", "sessionId", "referer", "userAgent", "ip", "location", "createdAt")
SELECT "id", "path", "userId", "sessionId", "referer", "userAgent", "ip", "location", "createdAt"
FROM "PageView" WHERE "scope" = 'console';

DELETE FROM "PageView" WHERE "scope" = 'console';
