-- 清理确认无业务消费的遗留字段（schema 已同步移除，代码无引用）
-- 备份：data/backups/blog-before-drop-orphan-20261226.db

-- 身份表：从未写入 / 读取的凭据占位列
ALTER TABLE "Identity" DROP COLUMN "credential";

-- 站点设置：RSS 总开关（站内无 RSS 输出，RSS 由插件提供）
ALTER TABLE "SiteSetting" DROP COLUMN "enableRss";
-- 站点设置：Markdown 代码语言角标开关（渲染链不读取）
ALTER TABLE "SiteSetting" DROP COLUMN "codeLanguageBadge";
-- 站点设置：友链申请旧字段（已由 linkApplyRequireContact 等替代）
ALTER TABLE "SiteSetting" DROP COLUMN "linkApplyUrlField";
ALTER TABLE "SiteSetting" DROP COLUMN "linkApplyEmailVerify";
ALTER TABLE "SiteSetting" DROP COLUMN "linkApplyContactVerify";
-- 站点设置：保留显示名称（已并入 reservedUsernames 并清空）
ALTER TABLE "SiteSetting" DROP COLUMN "reservedDisplayNames";
-- 站点设置：旧版单个内置 OAuth2 登录配置（已迁移到 OAuthProvider 表）
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2Name";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2ClientId";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2ClientSecret";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2AuthorizeUrl";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2TokenUrl";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2UserInfoUrl";
ALTER TABLE "SiteSetting" DROP COLUMN "oauth2Scope";
ALTER TABLE "SiteSetting" DROP COLUMN "enableOAuth2";
