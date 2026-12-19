-- 站长标识：全站仅一个用户可标记为站长，站长通知以其邮箱与手机号为准
ALTER TABLE "User" ADD COLUMN "siteOwner" BOOLEAN NOT NULL DEFAULT false;
