-- 独立页面改为按创建时间自动排序，并移除页面级侧边栏定制，删除以下三个废弃字段
ALTER TABLE "Page" DROP COLUMN "order";
ALTER TABLE "Page" DROP COLUMN "showSidebar";
ALTER TABLE "Page" DROP COLUMN "sidebarContent";
