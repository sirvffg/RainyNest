-- 友链：页面标题、申请增强、检测设置、RSS 订阅、评论识别
ALTER TABLE "SiteSetting" ADD COLUMN "linkPageTitle" TEXT NOT NULL DEFAULT '链接';
ALTER TABLE "SiteSetting" ADD COLUMN "linkSelfSubmissionEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplicationNotify" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyIntervalHours" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyMaxPerRun" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyCheckBacklink" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkRssEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkRssIntervalHours" INTEGER NOT NULL DEFAULT 6;
ALTER TABLE "SiteSetting" ADD COLUMN "linkRssMaxPerRun" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "SiteSetting" ADD COLUMN "linkRssPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "linkCommentApplyEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Link：RSS 订阅状态（订阅地址留空时自动发现）
ALTER TABLE "Link" ADD COLUMN "rssUrl" TEXT;
ALTER TABLE "Link" ADD COLUMN "rssState" TEXT NOT NULL DEFAULT 'IDLE';
ALTER TABLE "Link" ADD COLUMN "rssError" TEXT;
ALTER TABLE "Link" ADD COLUMN "rssCheckedAt" DATETIME;

-- 订阅条目
CREATE TABLE "LinkFeedItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "linkId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "summary" TEXT,
    "publishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LinkFeedItem_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "Link" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "LinkFeedItem_linkId_url_key" ON "LinkFeedItem"("linkId", "url");
CREATE INDEX "LinkFeedItem_publishedAt_idx" ON "LinkFeedItem"("publishedAt");
