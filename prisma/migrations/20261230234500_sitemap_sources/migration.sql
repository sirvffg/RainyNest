-- sitemap 改为来源注册表：记录被禁用的来源与自定义链接，移除上一版的两个固定开关
ALTER TABLE "SiteSetting" ADD COLUMN "sitemapDisabledSources" TEXT NOT NULL DEFAULT '';
ALTER TABLE "SiteSetting" ADD COLUMN "sitemapCustomUrls" TEXT NOT NULL DEFAULT '';
ALTER TABLE "SiteSetting" DROP COLUMN "sitemapIncludeTags";
ALTER TABLE "SiteSetting" DROP COLUMN "sitemapIncludeGallery";
