-- 按场景指定上传存储库（相册 / 友链 / 说说 / 文章）
-- 留空表示跟随「后台上传默认存储库 / 个人主页上传默认存储库」
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyGallery" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyFriendLink" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyMoment" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyPost" TEXT;
