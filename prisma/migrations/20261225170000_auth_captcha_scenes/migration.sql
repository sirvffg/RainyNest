-- 登录 / 注册 / 忘记密码人机验证场景开关（默认关闭 受全站人机验证总开关约束）
ALTER TABLE "SiteSetting" ADD COLUMN "loginCaptchaEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "registerCaptchaEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SiteSetting" ADD COLUMN "forgotPasswordCaptchaEnabled" BOOLEAN NOT NULL DEFAULT false;
