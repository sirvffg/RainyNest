-- 友链申请联系方式邮箱验证
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyEmailVerify" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LinkApplication" ADD COLUMN "emailVerified" BOOLEAN NOT NULL DEFAULT false;
