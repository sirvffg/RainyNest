-- 认证安全加固：会话二次验证时间、验证码失败次数、TOTP 防重放时间步
ALTER TABLE "Session" ADD COLUMN "reauthAt" DATETIME;
ALTER TABLE "VerificationCode" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AuthenticatorCredential" ADD COLUMN "lastUsedStep" INTEGER;
