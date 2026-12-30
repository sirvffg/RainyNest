-- 留言板：允许匿名留言开关（关闭后仅登录用户可提交，服务端接口同步拒绝）
ALTER TABLE "SiteSetting" ADD COLUMN "guestbookAllowAnonymous" BOOLEAN NOT NULL DEFAULT true;
