-- 评论支持挂载到非文章/页面宿主：新增 targetKey（如 links = 友链墙评论区）
ALTER TABLE "Comment" ADD COLUMN "targetKey" TEXT;

CREATE INDEX "Comment_targetKey_status_createdAt_idx" ON "Comment"("targetKey", "status", "createdAt");
