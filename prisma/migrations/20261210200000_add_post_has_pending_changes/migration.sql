-- AlterTable: 已发布文章保存后标记「已更新」
ALTER TABLE "Post" ADD COLUMN "hasPendingChanges" BOOLEAN NOT NULL DEFAULT false;
