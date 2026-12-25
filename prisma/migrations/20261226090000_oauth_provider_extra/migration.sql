-- 自定义 OAuth2 提供方：帮助页、展示顺序、忽略 SSL、授权附加参数
ALTER TABLE "OAuthProvider" ADD COLUMN "ignoreSsl" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OAuthProvider" ADD COLUMN "extraAuthParams" TEXT;
ALTER TABLE "OAuthProvider" ADD COLUMN "helpUrl" TEXT;
ALTER TABLE "OAuthProvider" ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;
