-- 用户注册设置（后台「设置 → 用户」）
ALTER TABLE "SiteSetting" ADD COLUMN "registerRequireEmail" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "unverifiedRestriction" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "SiteSetting" ADD COLUMN "reservedUsernames" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "reservedDisplayNames" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "defaultRegisterRole" TEXT NOT NULL DEFAULT 'viewer';
ALTER TABLE "SiteSetting" ADD COLUMN "registerAgreementEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "registerAgreementTitle" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "registerAgreementContent" TEXT;
