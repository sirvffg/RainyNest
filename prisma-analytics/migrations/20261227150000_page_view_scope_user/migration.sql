-- AlterTable
ALTER TABLE "PageView" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'frontend';
ALTER TABLE "PageView" ADD COLUMN "userId" TEXT;

-- CreateIndex
CREATE INDEX "PageView_scope_createdAt_idx" ON "PageView"("scope", "createdAt");
