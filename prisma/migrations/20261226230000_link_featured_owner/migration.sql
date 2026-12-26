-- 精选友链 + 友链归属用户
ALTER TABLE "Link" ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Link" ADD COLUMN "ownerUserId" TEXT;

CREATE INDEX IF NOT EXISTS "Link_ownerUserId_idx" ON "Link"("ownerUserId");
