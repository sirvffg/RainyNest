-- CreateTable：增量聚合游标（进程重启后从库里的位置继续，避免重启后第一条访问被当成已处理而漏计）
CREATE TABLE IF NOT EXISTS "AggregateCursor" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "value" DATETIME NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
