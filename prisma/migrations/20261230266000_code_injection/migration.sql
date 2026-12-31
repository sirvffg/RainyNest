-- 代码注入：全局 head / 内容页 head / 页脚（对齐 Halo 的 CodeInjection）
ALTER TABLE "SiteSetting" ADD COLUMN "codeInjectionGlobalHead" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "codeInjectionContentHead" TEXT;
ALTER TABLE "SiteSetting" ADD COLUMN "codeInjectionFooter" TEXT;
