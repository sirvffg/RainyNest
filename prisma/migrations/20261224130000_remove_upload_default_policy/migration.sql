-- 上传存储库改为在弹窗里自主选择：删除「后台上传默认存储库 / 个人主页上传默认存储库」
-- 场景存储库（相册 / 友链 / 说说 / 文章）保留，留空按优先级（0 最高）自动选
ALTER TABLE "SiteSetting" DROP COLUMN "storagePolicyConsole";
ALTER TABLE "SiteSetting" DROP COLUMN "storagePolicyUser";
