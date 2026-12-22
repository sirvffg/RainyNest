-- 附件豁免自动清理：标记后不再被孤儿清理与回收站过期清理处理
ALTER TABLE "Attachment" ADD COLUMN "cleanupExempt" BOOLEAN NOT NULL DEFAULT false;
