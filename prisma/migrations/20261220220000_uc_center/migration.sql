-- 个人中心：站内消息 / 通知偏好 / 文章审核状态

-- AlterTable
ALTER TABLE "User" ADD COLUMN "notifyPrefs" TEXT;

-- AlterTable
ALTER TABLE "Post" ADD COLUMN "reviewNote" TEXT;
ALTER TABLE "Post" ADD COLUMN "submittedAt" DATETIME;
ALTER TABLE "Post" ADD COLUMN "reviewedAt" DATETIME;

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT,
    "url" TEXT,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");
