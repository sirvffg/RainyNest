-- 评论图片也支持在设置里单独指定存储库
-- 留空表示按优先级（0 最高）自动选
ALTER TABLE "SiteSetting" ADD COLUMN "storagePolicyComment" TEXT;
