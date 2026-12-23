-- 秒传默认只在本次选择的存储库内复用（区分存储库）
-- 历史记录都是旧默认值 all，统一切换为 policy，避免上传到 A 库却返回 B 库地址
-- 后台仍可在「设置 → 附件」里改回「不区分（全站复用）」
UPDATE "SiteSetting" SET "uploadDedupeScope" = 'policy' WHERE "uploadDedupeScope" = 'all';
