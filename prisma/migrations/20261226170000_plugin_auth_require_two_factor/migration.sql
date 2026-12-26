-- 插件登录方式：是否要求登录二次验证（默认开启）
ALTER TABLE "PluginAuthProviderState" ADD COLUMN "requireTwoFactor" BOOLEAN NOT NULL DEFAULT true;
