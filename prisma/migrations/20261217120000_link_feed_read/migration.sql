-- 订阅条目：已读状态
ALTER TABLE "LinkFeedItem" ADD COLUMN "read" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "LinkFeedItem_linkId_read_idx" ON "LinkFeedItem"("linkId", "read");
