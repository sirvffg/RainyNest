-- 友链申请：联系方式邮箱遵守注册邮箱策略的开关（默认开启）
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyEmailPolicy" BOOLEAN NOT NULL DEFAULT true;
