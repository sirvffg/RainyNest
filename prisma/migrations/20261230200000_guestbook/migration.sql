-- 留言板（独立于评论系统）：自有数据表 + 站点设置 + 前台菜单入口

-- CreateTable
CREATE TABLE "GuestbookEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "nickname" TEXT NOT NULL,
    "email" TEXT,
    "website" TEXT,
    "guestId" TEXT,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "reply" TEXT,
    "repliedAt" DATETIME,
    "repliedBy" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "ipLocation" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "GuestbookEntry_status_createdAt_idx" ON "GuestbookEntry"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GuestbookEntry_guestId_idx" ON "GuestbookEntry"("guestId");

-- AlterTable：留言板设置
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookModeration" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookCaptchaEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookPageTitle" TEXT NOT NULL DEFAULT '留言板';
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookPageSubtitle" TEXT NOT NULL DEFAULT '想说什么都可以留在这里';

-- 前台菜单入口：已存在 /guestbook 时不重复插入
INSERT INTO "Menu" ("id", "name", "url", "order", "createdAt")
SELECT 'menu-guestbook', '留言板', '/guestbook', 7, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Menu" WHERE "url" = '/guestbook');
