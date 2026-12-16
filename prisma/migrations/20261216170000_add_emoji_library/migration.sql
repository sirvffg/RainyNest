-- 表情库：后台可开关/排序内置库，可新建库并上传 Lottie 表情
CREATE TABLE "EmojiLibrary" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "license" TEXT,
    "homepage" TEXT,
    "source" TEXT NOT NULL DEFAULT 'custom',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "EmojiItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "libraryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "char" TEXT NOT NULL DEFAULT '',
    "file" TEXT NOT NULL,
    "thumb" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmojiItem_libraryId_fkey" FOREIGN KEY ("libraryId") REFERENCES "EmojiLibrary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EmojiLibrary_slug_key" ON "EmojiLibrary"("slug");
CREATE INDEX "EmojiLibrary_sortOrder_idx" ON "EmojiLibrary"("sortOrder");
CREATE UNIQUE INDEX "EmojiItem_name_key" ON "EmojiItem"("name");
CREATE INDEX "EmojiItem_libraryId_sortOrder_idx" ON "EmojiItem"("libraryId", "sortOrder");
