-- 插件通过 ctx.authProviders.register 声明的登录方式：宿主保存启用状态、排序与字段配置
CREATE TABLE "PluginAuthProviderState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "pluginSlug" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "configJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "PluginAuthProviderState_pluginSlug_key_key" ON "PluginAuthProviderState"("pluginSlug", "key");
CREATE INDEX "PluginAuthProviderState_pluginSlug_idx" ON "PluginAuthProviderState"("pluginSlug");
