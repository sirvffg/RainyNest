-- 插件页面上传场景（JSON 对象：sceneKey → StoragePolicy.id）
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyScenes" TEXT;
