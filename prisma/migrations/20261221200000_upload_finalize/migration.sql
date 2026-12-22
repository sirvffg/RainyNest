-- 附件体系收尾：秒传范围 / clamd unix socket / 存储提供者状态持久化

-- 秒传范围：all 跨后端复用 | policy 仅同一后端内复用
ALTER TABLE "SiteSetting" ADD COLUMN "uploadDedupeScope" TEXT NOT NULL DEFAULT 'all';
-- clamd 的 unix socket 路径，填了优先于 TCP
ALTER TABLE "SiteSetting" ADD COLUMN "virusScanSocket" TEXT;

CREATE TABLE "ProviderState" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "coolingUntil" DATETIME,
    "lastError" TEXT,
    "lastErrorAt" DATETIME,
    "lastSuccessAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);
