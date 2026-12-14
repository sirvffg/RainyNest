-- 页面新增正文格式字段：markdown（默认）| html（沙箱渲染 允许脚本与接口调用）
ALTER TABLE "Page" ADD COLUMN "contentFormat" TEXT NOT NULL DEFAULT 'markdown';
