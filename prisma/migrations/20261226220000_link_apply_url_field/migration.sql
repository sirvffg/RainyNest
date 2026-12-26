-- 友链申请表单：新增友链地址（站点网址）字段三态配置
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyUrlField" TEXT NOT NULL DEFAULT 'required';
