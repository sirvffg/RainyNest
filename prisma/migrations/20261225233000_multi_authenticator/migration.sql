-- 支持绑定多个 Authenticator 验证器
CREATE TABLE "AuthenticatorCredential" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "secret" TEXT,
    "pendingSecret" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" DATETIME,
    "lastUsedAt" DATETIME,
    CONSTRAINT "AuthenticatorCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AuthenticatorCredential_userId_idx" ON "AuthenticatorCredential"("userId");

-- 迁移已有的单验证器绑定数据
INSERT INTO "AuthenticatorCredential" ("id", "userId", "name", "secret", "pendingSecret", "createdAt", "verifiedAt", "lastUsedAt")
SELECT lower(hex(randomblob(16))), "id", 'Authenticator 验证器', "totpSecret", NULL, COALESCE("totpEnabledAt", CURRENT_TIMESTAMP), COALESCE("totpEnabledAt", CURRENT_TIMESTAMP), NULL
FROM "User"
WHERE "totpSecret" IS NOT NULL AND "totpEnabledAt" IS NOT NULL;
