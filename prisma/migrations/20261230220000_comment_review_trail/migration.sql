-- 评论审核留痕：审核时间、审核人、拒绝原因（插件自动判定或创建即通过时留空）
ALTER TABLE "Comment" ADD COLUMN "reviewedAt" DATETIME;
ALTER TABLE "Comment" ADD COLUMN "reviewedBy" TEXT;
ALTER TABLE "Comment" ADD COLUMN "rejectReason" TEXT;
