-- 友链管理升级：分组表、申请审核表、链接检测字段，并把旧的 category 字符串迁移为分组

-- 1. 分组表
CREATE TABLE "LinkGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "LinkGroup_name_key" ON "LinkGroup"("name");

-- 2. 友链申请表
CREATE TABLE "LinkApplication" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "logo" TEXT,
    "description" TEXT,
    "email" TEXT,
    "feedUrls" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "source" TEXT NOT NULL DEFAULT 'FORM',
    "ip" TEXT,
    "userAgent" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. 站点设置：申请开关与待审核容量
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplicationEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplicationCapacity" INTEGER NOT NULL DEFAULT 100;

-- 4. 记录旧 category，按去重后的分类生成分组
CREATE TABLE "_LinkCategoryBackfill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "category" TEXT
);
INSERT INTO "_LinkCategoryBackfill" ("id", "category") SELECT "id", "category" FROM "Link";

INSERT INTO "LinkGroup" ("id", "name", "order", "createdAt")
SELECT lower(hex(randomblob(12))), "category", 0, CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT trim("category") AS "category"
    FROM "Link"
    WHERE "category" IS NOT NULL AND trim("category") <> ''
)
ORDER BY "category";

-- 5. 重建 Link 表：新增 groupId / 检测字段 / updatedAt，移除 category
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Link" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "logo" TEXT,
    "description" TEXT,
    "groupId" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "checkState" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "checkStatusCode" INTEGER,
    "checkFinalUrl" TEXT,
    "checkError" TEXT,
    "checkedAt" DATETIME,
    "backlinkScanUrl" TEXT,
    "backlinkState" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "backlinkMatchedUrl" TEXT,
    "backlinkCheckedAt" DATETIME,
    CONSTRAINT "Link_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "LinkGroup" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Link" (
    "id", "name", "url", "logo", "description", "order", "status", "createdAt", "updatedAt"
)
SELECT
    "id", "name", "url", "logo", "description", "order", "status", "createdAt", "createdAt"
FROM "Link";
DROP TABLE "Link";
ALTER TABLE "new_Link" RENAME TO "Link";
PRAGMA foreign_keys=ON;

-- 6. 回填分组归属并清理临时表
UPDATE "Link" SET "groupId" = (
    SELECT g."id"
    FROM "LinkGroup" g
    JOIN "_LinkCategoryBackfill" c ON g."name" = trim(c."category")
    WHERE c."id" = "Link"."id"
);
DROP TABLE "_LinkCategoryBackfill";
