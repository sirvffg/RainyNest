-- 存储用量计数器（单行）
CREATE TABLE "StorageUsage" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'global',
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
);

-- 内容 URL 引用索引（附件被哪些内容引用）
CREATE TABLE "ContentUrl" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "ContentUrl_url_sourceType_sourceId_key" ON "ContentUrl"("url", "sourceType", "sourceId");
CREATE INDEX "ContentUrl_url_idx" ON "ContentUrl"("url");
CREATE INDEX "ContentUrl_sourceType_sourceId_idx" ON "ContentUrl"("sourceType", "sourceId");

-- 系统标记（引用索引重建状态等）
CREATE TABLE "SystemFlag" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
