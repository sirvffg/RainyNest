-- 定时任务执行记录表：持久化累计执行次数与上次执行结果，进程重启后回填，避免统计清零
CREATE TABLE "SchedulerTaskState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'system',
    "intervalSeconds" INTEGER NOT NULL,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "lastStatus" TEXT,
    "lastRunAt" DATETIME,
    "lastDurationMs" INTEGER,
    "lastError" TEXT,
    "nextRunAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "SchedulerTaskState_source_idx" ON "SchedulerTaskState"("source");
