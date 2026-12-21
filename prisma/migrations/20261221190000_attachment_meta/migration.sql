-- 附件元信息补齐（场景 / 存储路径 / 图片宽高 / 可见性 / 存储策略引用）+ 附件操作审计 + 配额与签名密钥
-- 说明：Attachment 的 scene / path / width / height / policyId 与 StoragePolicy 表在历史库中已存在，这里只补差异部分

ALTER TABLE "Attachment" ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'public';

CREATE INDEX "Attachment_scene_idx" ON "Attachment"("scene");
CREATE INDEX "Attachment_visibility_idx" ON "Attachment"("visibility");

CREATE TABLE "AttachmentLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "attachmentId" TEXT,
    "url" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" TEXT,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "AttachmentLog_attachmentId_idx" ON "AttachmentLog"("attachmentId");
CREATE INDEX "AttachmentLog_createdAt_idx" ON "AttachmentLog"("createdAt");
CREATE INDEX "AttachmentLog_action_idx" ON "AttachmentLog"("action");

-- 全站存储配额（MB，0 表示不限制）与私有附件签名密钥
ALTER TABLE "SiteSetting" ADD COLUMN "storageQuotaMb" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SiteSetting" ADD COLUMN "uploadSignSecret" TEXT;
