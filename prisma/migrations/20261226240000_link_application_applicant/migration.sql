-- 友链申请记录提交时的登录用户，用于审核通过时确定友链归属
ALTER TABLE "LinkApplication" ADD COLUMN "applicantUserId" TEXT;
