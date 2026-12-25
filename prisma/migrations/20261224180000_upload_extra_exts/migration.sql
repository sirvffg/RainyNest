-- 附件设置：允许后台自定义上传扩展名（只校验后缀、不做内容检测）

ALTER TABLE "SiteSetting" ADD COLUMN "uploadExtraExts" TEXT;
