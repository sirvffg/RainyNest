-- 自定义 OAuth2 / OIDC 登录提供方（可配置多套）
CREATE TABLE "OAuthProvider" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "description" TEXT,
    "logoUrl" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "clientId" TEXT NOT NULL,
    "clientSecret" TEXT NOT NULL,
    "authorizationUrl" TEXT NOT NULL,
    "tokenUrl" TEXT NOT NULL,
    "userInfoUrl" TEXT NOT NULL,
    "scopes" TEXT NOT NULL DEFAULT 'openid profile email',
    "scopeSeparator" TEXT NOT NULL DEFAULT ' ',
    "userInfoMethod" TEXT NOT NULL DEFAULT 'header',
    "userIdAttribute" TEXT NOT NULL DEFAULT 'sub',
    "emailAttribute" TEXT DEFAULT 'email',
    "nameAttribute" TEXT DEFAULT 'name',
    "avatarAttribute" TEXT DEFAULT 'picture',
    "proxyUrl" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "OAuthProvider_slug_key" ON "OAuthProvider"("slug");
