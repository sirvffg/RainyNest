-- 友链检测：可达性检测开关、自动寻找友链页开关
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyCheckReachable" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkVerifyDiscoverBacklink" BOOLEAN NOT NULL DEFAULT true;
