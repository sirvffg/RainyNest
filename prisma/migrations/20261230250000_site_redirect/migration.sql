-- 规范域名重定向：旧域名 / www 变体 301 到站点 URL 的主域名
ALTER TABLE "SiteSetting" ADD COLUMN "siteRedirectEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "siteRedirectHosts" TEXT NOT NULL DEFAULT '';
