-- 订阅源开关：关闭后 /rss.xml 与 /atom.xml 返回 404，前台不再声明订阅地址
ALTER TABLE "SiteSetting" ADD COLUMN "enableRss" BOOLEAN NOT NULL DEFAULT true;
