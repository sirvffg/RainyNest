-- 记录访问文档的 HTTP 状态码（浏览器 Navigation Timing 的 responseStatus 上报）
-- 未知（旧浏览器 / 未上报）为 NULL，不影响既有统计口径

ALTER TABLE "PageView" ADD COLUMN "status" INTEGER;
ALTER TABLE "OnlineVisitor" ADD COLUMN "status" INTEGER;
