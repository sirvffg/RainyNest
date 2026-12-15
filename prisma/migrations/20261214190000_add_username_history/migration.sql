-- 用户名历史表：改名后旧用户名保留，防止被抢注或冒用
CREATE TABLE "UsernameHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "changedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsernameHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "UsernameHistory_username_key" ON "UsernameHistory"("username");
CREATE INDEX "UsernameHistory_userId_idx" ON "UsernameHistory"("userId");
