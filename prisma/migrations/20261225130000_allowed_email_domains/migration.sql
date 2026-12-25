-- 允许注册的邮箱域名名单（换行或逗号分隔 为空不限制）
ALTER TABLE "SiteSetting" ADD COLUMN "allowedEmailDomains" TEXT;
