-- 搜索引擎验证配置：由固定的 google/baidu 两列改为可自由增删的元标签映射
-- 结构：JSON 对象，键为站点验证 meta 的 name，值为验证码
ALTER TABLE "SiteSetting" ADD COLUMN "siteVerifications" TEXT;

-- 迁移旧值（保留为空串的键会在读取时被过滤）
UPDATE "SiteSetting"
SET "siteVerifications" = json_object(
  'google-site-verification', NULLIF("googleVerification", ''),
  'baidu-site-verification', NULLIF("baiduVerification", '')
)
WHERE ("googleVerification" IS NOT NULL AND "googleVerification" <> '')
   OR ("baiduVerification" IS NOT NULL AND "baiduVerification" <> '');

ALTER TABLE "SiteSetting" DROP COLUMN "googleVerification";
ALTER TABLE "SiteSetting" DROP COLUMN "baiduVerification";
