-- 独立页面增加作者字段：记录创建者，作者被删除时置空
PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Page" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "contentFormat" TEXT NOT NULL DEFAULT 'markdown',
    "allowComment" BOOLEAN NOT NULL DEFAULT false,
    "authorId" TEXT,
    CONSTRAINT "Page_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Page" ("id", "title", "slug", "content", "summary", "status", "createdAt", "updatedAt", "contentFormat", "allowComment")
SELECT "id", "title", "slug", "content", "summary", "status", "createdAt", "updatedAt", "contentFormat", "allowComment" FROM "Page";
DROP TABLE "Page";
ALTER TABLE "new_Page" RENAME TO "Page";
CREATE UNIQUE INDEX "Page_slug_key" ON "Page"("slug");
CREATE INDEX "Page_authorId_idx" ON "Page"("authorId");

PRAGMA foreign_keys=ON;
