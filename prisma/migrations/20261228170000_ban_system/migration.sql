-- 封禁系统：账号封禁字段、IP 封禁表、封禁申诉表、申诉人机验证开关
-- 账号封禁与 status 相互独立：解封只清空 bannedAt/banReason/bannedBy，不会误改启用状态

ALTER TABLE "User" ADD COLUMN "bannedAt" DATETIME;
ALTER TABLE "User" ADD COLUMN "banReason" TEXT;
ALTER TABLE "User" ADD COLUMN "bannedBy" TEXT;

ALTER TABLE "SiteSetting" ADD COLUMN "banAppealCaptchaEnabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "IpBan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ip" TEXT NOT NULL,
    "reason" TEXT,
    "bannedBy" TEXT,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "IpBan_ip_key" ON "IpBan"("ip");
CREATE INDEX "IpBan_expiresAt_idx" ON "IpBan"("expiresAt");

CREATE TABLE "BanAppeal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "ip" TEXT,
    "userId" TEXT,
    "username" TEXT,
    "contact" TEXT,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reply" TEXT,
    "handledBy" TEXT,
    "handledAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "BanAppeal_token_key" ON "BanAppeal"("token");
CREATE INDEX "BanAppeal_status_createdAt_idx" ON "BanAppeal"("status", "createdAt");
CREATE INDEX "BanAppeal_ip_idx" ON "BanAppeal"("ip");
CREATE INDEX "BanAppeal_userId_idx" ON "BanAppeal"("userId");
