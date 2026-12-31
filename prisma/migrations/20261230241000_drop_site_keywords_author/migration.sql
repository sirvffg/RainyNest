-- 移除无实际作用的全站关键词与作者设置：keywords 已被主流搜索引擎忽略，author 从未被任何输出读取
ALTER TABLE "SiteSetting" DROP COLUMN "keywords";
ALTER TABLE "SiteSetting" DROP COLUMN "author";
