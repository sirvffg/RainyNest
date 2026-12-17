-- 安全验证：全站通用人机验证配置
ALTER TABLE "SiteSetting" ADD COLUMN "captchaEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "captchaType" TEXT NOT NULL DEFAULT 'ALPHANUMERIC';
ALTER TABLE "SiteSetting" ADD COLUMN "captchaLength" INTEGER NOT NULL DEFAULT 4;
ALTER TABLE "SiteSetting" ADD COLUMN "captchaArithmeticRange" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "SiteSetting" ADD COLUMN "turnstileSiteKey" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "turnstileSecretKey" TEXT;
