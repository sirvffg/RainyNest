-- 自动寻找友链页的候选路径（后台可编辑，null 用内置默认值）
ALTER TABLE "SiteSetting" ADD COLUMN "linkDiscoverPaths" TEXT;
