-- sitemap 单条链接隐藏：记录被排除的具体 URL（换行分隔）
ALTER TABLE "SiteSetting" ADD COLUMN "sitemapExcludedUrls" TEXT NOT NULL DEFAULT '';
