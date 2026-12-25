-- LDAP 属性映射 搜索范围与自动创建账号
ALTER TABLE "SiteSetting" ADD COLUMN "ldapSearchScope" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "ldapUsernameAttr" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "ldapEmailAttr" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "ldapDisplayNameAttr" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "ldapAutoCreate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "ldapDefaultRole" TEXT;
