-- 友链申请：新增「友链页面」（反链页）字段与对应后台三态设置
ALTER TABLE "LinkApplication" ADD COLUMN "backlinkUrl" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "linkApplyBacklinkField" TEXT NOT NULL DEFAULT 'optional';
