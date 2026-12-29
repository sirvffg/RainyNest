-- 友链申请条款：开启且填写后，前台申请表单先被条款覆盖，看完并同意后才显示表单
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyTermsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyTerms" TEXT;
