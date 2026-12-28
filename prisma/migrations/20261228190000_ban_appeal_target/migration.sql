-- 申诉诉求：仅解封 IP / 仅解封账号 / 两者都解封
ALTER TABLE "BanAppeal" ADD COLUMN "target" TEXT NOT NULL DEFAULT 'both';
