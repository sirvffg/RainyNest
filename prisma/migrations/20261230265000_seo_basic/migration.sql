-- SEO 基本：屏蔽搜索引擎开关与站点关键词（关键词此前被移除，这里按 Halo Seo 设置重新加回）
ALTER TABLE "SiteSetting" ADD COLUMN "seoBlockSpiders" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "keywords" TEXT;
