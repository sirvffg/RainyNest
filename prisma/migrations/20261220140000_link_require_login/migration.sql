-- 友链申请：是否要求先登录（登录后免联系方式验证）
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyRequireLogin" BOOLEAN NOT NULL DEFAULT false;
