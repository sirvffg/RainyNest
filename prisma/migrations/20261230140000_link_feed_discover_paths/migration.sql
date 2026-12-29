-- 友链订阅：自动发现订阅时的候选路径（一行一条 与反链候选路径同格式）
ALTER TABLE "SiteSetting" ADD COLUMN "linkFeedDiscoverPaths" TEXT NOT NULL DEFAULT '/feed
/rss
/rss.xml
/atom.xml
/feed.xml
/index.xml
/feed/
/rss/
/blog/feed
/posts/index.xml';
