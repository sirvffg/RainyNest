-- 订阅条目：收藏 / 稍后读 / 隐藏
ALTER TABLE "LinkFeedItem" ADD COLUMN "favorite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LinkFeedItem" ADD COLUMN "readLater" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LinkFeedItem" ADD COLUMN "hidden" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "LinkFeedItem_linkId_hidden_idx" ON "LinkFeedItem"("linkId", "hidden");
