-- 友链审核结果通知申请人的开关
ALTER TABLE "SiteSetting" ADD COLUMN "linkNotifyApplicantOnApprove" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SiteSetting" ADD COLUMN "linkNotifyApplicantOnReject" BOOLEAN NOT NULL DEFAULT true;
