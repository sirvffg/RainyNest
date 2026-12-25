-- Authenticator 换绑待确认密钥
ALTER TABLE "User" ADD COLUMN "totpPendingSecret" TEXT;
