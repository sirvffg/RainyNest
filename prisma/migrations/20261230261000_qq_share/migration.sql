-- QQ 分享：文章页「分享到 QQ」按钮开关（QQ 官方分享组件，无需 AppID）
ALTER TABLE "SiteSetting" ADD COLUMN "qqShareEnabled" BOOLEAN NOT NULL DEFAULT false;
