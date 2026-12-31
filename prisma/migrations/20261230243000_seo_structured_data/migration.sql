-- 结构化数据（JSON-LD）配置：总开关 + 发布者实体信息
-- 发布者名称/链接/Logo 留空时由读取端回落到站点标题/站点 URL/站点 Logo
ALTER TABLE "SiteSetting" ADD COLUMN "enableStructuredData" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "seoPublisherType" TEXT NOT NULL DEFAULT 'Organization';
ALTER TABLE "SiteSetting" ADD COLUMN "seoPublisherName" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "seoPublisherUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "seoPublisherLogo" TEXT;
