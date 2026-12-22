-- 上传默认存储库：后台（console）与个人主页（uc）分别指定，留空按策略优先级
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyConsole" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyUser" TEXT;
