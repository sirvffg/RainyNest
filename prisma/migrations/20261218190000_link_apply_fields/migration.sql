-- 前台友链申请表单字段配置：hidden / optional / required
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyLogoField" TEXT NOT NULL DEFAULT 'optional';
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyEmailField" TEXT NOT NULL DEFAULT 'optional';
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyDescriptionField" TEXT NOT NULL DEFAULT 'optional';
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyFeedField" TEXT NOT NULL DEFAULT 'hidden';
