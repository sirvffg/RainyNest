-- 扩展开发令牌：CLI `ext dev` 热更新鉴权用，后台「设置 → 站点 → 运维」配置
ALTER TABLE "SiteSetting" ADD COLUMN "extDevToken" TEXT;
