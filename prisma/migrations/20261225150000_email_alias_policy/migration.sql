-- 注册邮箱防别名策略（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "qqEmailDigitsOnly" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "blockEmailPlusAlias" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "blockGmailDotAlias" BOOLEAN NOT NULL DEFAULT true;

-- 常用域名名单补充 googlemail.com（与 gmail.com 视为同一邮箱规范化去重）
UPDATE "SiteSetting"
SET "allowedEmailDomains" = TRIM("allowedEmailDomains" || char(10) || 'googlemail.com')
WHERE "allowedEmailDomains" IS NOT NULL
  AND TRIM("allowedEmailDomains") <> ''
  AND "allowedEmailDomains" LIKE '%gmail.com%'
  AND "allowedEmailDomains" NOT LIKE '%googlemail.com%';
