-- sitemap 内容范围开关：标签页、相册（列表与详情）
ALTER TABLE "SiteSetting" ADD COLUMN "sitemapIncludeTags" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "sitemapIncludeGallery" BOOLEAN NOT NULL DEFAULT true;
