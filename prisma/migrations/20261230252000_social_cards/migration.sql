-- 社交卡片：Open Graph 与 X（Twitter）卡片开关、默认图片与卡片类型
ALTER TABLE "SiteSetting" ADD COLUMN "openGraphEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "openGraphImage" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "twitterCardEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "twitterCardType" TEXT NOT NULL DEFAULT 'summary_large_image';
ALTER TABLE "SiteSetting" ADD COLUMN "twitterImage" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "twitterCreator" TEXT;
