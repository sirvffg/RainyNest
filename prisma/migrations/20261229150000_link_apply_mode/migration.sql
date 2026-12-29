-- 友链申请入口展示方式：page=单独申请页面 modal=按钮弹出卡片
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyMode" TEXT NOT NULL DEFAULT 'page';
