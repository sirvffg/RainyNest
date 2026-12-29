-- 友链申请审核通过时，是否给没有账号的申请人自动建号
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyAutoCreateAccount" BOOLEAN NOT NULL DEFAULT true;
