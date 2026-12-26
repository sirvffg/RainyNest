-- 清理历史遗留列：这些列在 schema.prisma 中已不存在，代码零引用，数据已迁移或为空
-- 备份：data/backups/blog-before-drop-orphan-20261226.db

-- 早期附件存储对象 key（现由 Attachment.path + storage 表达）
ALTER TABLE "Attachment" DROP COLUMN "key";

-- 早期按用途拆分的存储库设置（现由 storagePolicyScenes / storagePolicyAvatar / storagePolicyOther 等场景字段替代）
ALTER TABLE "SiteSetting" DROP COLUMN "attachmentPolicyId";
ALTER TABLE "SiteSetting" DROP COLUMN "attachmentUcPolicyId";
ALTER TABLE "SiteSetting" DROP COLUMN "attachmentAvatarPolicyId";

-- 早期单验证器 TOTP 字段（数据已迁移到 AuthenticatorCredential）
ALTER TABLE "User" DROP COLUMN "totpSecret";
ALTER TABLE "User" DROP COLUMN "totpEnabledAt";
ALTER TABLE "User" DROP COLUMN "totpPendingSecret";
