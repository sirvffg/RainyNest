-- 发件人显示名称：各发件通道通用，留空只用邮箱地址
ALTER TABLE "SiteSetting" ADD COLUMN "mailFromName" TEXT;
