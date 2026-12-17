-- 友链页留言区开关：关闭后前台不渲染评论区，评论接口也拒绝写入
ALTER TABLE "SiteSetting" ADD COLUMN "linkCommentsEnabled" BOOLEAN NOT NULL DEFAULT true;
