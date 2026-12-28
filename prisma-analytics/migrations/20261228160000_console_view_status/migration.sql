-- 后台访问也记录文档 HTTP 状态码（浏览器 Navigation Timing 上报）
-- 未知（旧浏览器 / 未上报）为 NULL，不影响既有数据

ALTER TABLE "ConsoleView" ADD COLUMN "status" INTEGER;
