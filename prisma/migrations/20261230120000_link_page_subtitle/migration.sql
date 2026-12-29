-- 友链页副标题：后台可配置，留空则前台不显示
ALTER TABLE "SiteSetting" ADD COLUMN "linkPageSubtitle" TEXT NOT NULL DEFAULT '每一条链接 都是一次相遇';
