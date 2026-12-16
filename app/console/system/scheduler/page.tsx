// app/console/system/scheduler/page.tsx — 系统级定时任务（宿主内置页面）
// 服务端只负责首屏快照，后续由 SchedulerLive 通过 SSE 每 2 秒接收最新状态
import type { Metadata } from 'next';
import { getSchedulerStatus, listTasks, SCHEDULER_TICK_MS } from '@/lib/scheduler';
import SchedulerLive from './SchedulerLive';

export const metadata: Metadata = { title: '定时任务' };
export const dynamic = 'force-dynamic';

export default function SchedulerPage() {
  return (
    <SchedulerLive
      initialTasks={listTasks()}
      initialStatus={getSchedulerStatus()}
      tickMs={SCHEDULER_TICK_MS}
    />
  );
}
