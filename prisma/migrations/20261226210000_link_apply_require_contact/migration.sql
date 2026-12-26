-- 友链申请需要验证联系方式（与「申请需要登录」互斥，登录优先）
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyRequireContact" BOOLEAN NOT NULL DEFAULT false;
