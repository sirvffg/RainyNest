-- 原「通用 OAuth2」单套配置并入多套自定义 OAuth2 提供方 保留原回调地址 /api/auth/callback/oauth2
INSERT INTO "OAuthProvider" (
  "id", "slug", "displayName", "description", "logoUrl", "enabled",
  "clientId", "clientSecret", "authorizationUrl", "tokenUrl", "userInfoUrl",
  "scopes", "scopeSeparator", "userInfoMethod",
  "userIdAttribute", "emailAttribute", "nameAttribute", "avatarAttribute",
  "proxyUrl", "createdAt", "updatedAt"
)
SELECT
  'legacy-oauth2',
  'oauth2',
  COALESCE(NULLIF(TRIM("oauth2Name"), ''), 'OAuth2'),
  '从原通用 OAuth2 设置自动迁移',
  NULL,
  COALESCE("enableOAuth2", 1),
  "oauth2ClientId",
  "oauth2ClientSecret",
  "oauth2AuthorizeUrl",
  "oauth2TokenUrl",
  "oauth2UserInfoUrl",
  COALESCE(NULLIF(TRIM("oauth2Scope"), ''), 'openid profile email'),
  ' ',
  'header',
  'sub',
  'email',
  'name',
  'picture',
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "SiteSetting"
WHERE "id" = 'default'
  AND "oauth2ClientId" IS NOT NULL AND TRIM("oauth2ClientId") != ''
  AND "oauth2ClientSecret" IS NOT NULL AND TRIM("oauth2ClientSecret") != ''
  AND "oauth2AuthorizeUrl" IS NOT NULL AND TRIM("oauth2AuthorizeUrl") != ''
  AND "oauth2TokenUrl" IS NOT NULL AND TRIM("oauth2TokenUrl") != ''
  AND "oauth2UserInfoUrl" IS NOT NULL AND TRIM("oauth2UserInfoUrl") != ''
  AND NOT EXISTS (SELECT 1 FROM "OAuthProvider" WHERE "slug" = 'oauth2');
