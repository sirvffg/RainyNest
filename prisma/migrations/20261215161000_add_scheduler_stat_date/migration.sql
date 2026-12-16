-- 执行次数按天统计：新增 statDate 记录计数所属日期，跨天后计数归零
ALTER TABLE "SchedulerTaskState" ADD COLUMN "statDate" TEXT;
