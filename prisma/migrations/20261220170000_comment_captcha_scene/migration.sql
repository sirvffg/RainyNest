-- 评论人机验证接入通用验证码：新增评论场景开关
ALTER TABLE "SiteSetting" ADD COLUMN "commentCaptchaEnabled" BOOLEAN NOT NULL DEFAULT true;
