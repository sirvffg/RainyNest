-- 友链增加联系方式字段（邮箱 / TG / 微信等，仅后台可见）
ALTER TABLE "Link" ADD COLUMN "contact" TEXT;
