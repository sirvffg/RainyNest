-- 路径重定向：死链跳转规则，JSON 数组 [{ from, to, type }]
ALTER TABLE "SiteSetting" ADD COLUMN "pathRedirectEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "pathRedirectRules" TEXT NOT NULL DEFAULT '';
