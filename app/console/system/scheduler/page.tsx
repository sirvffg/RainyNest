// app/console/system/scheduler/page.tsx — 系统级定时任务（宿主内置页面）
import type { Metadata } from 'next';
import { AlarmClock, Timer } from 'lucide-react';
import { listTasks, SCHEDULER_TICK_MS } from '@/lib/scheduler';
import type { SchedulerTaskInfo } from '@/lib/plugin/types';
import RefreshButton from './RefreshButton';

export const metadata: Metadata = { title: '定时任务' };
export const dynamic = 'force-dynamic';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`;
}

function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`;
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '-';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function sourceLabel(source: string): string {
  if (source === 'system') return '系统';
  if (source.startsWith('plugin:')) return `插件 · ${source.slice(7)}`;
  return source;
}

function StatusBadge({ task }: { task: SchedulerTaskInfo }) {
  const base =
    'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium';
  if (task.running) {
    return (
      <span className={`${base} bg-primary/10 text-primary`}>
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
        执行中
      </span>
    );
  }
  if (task.lastStatus === 'error') {
    return (
      <span className={`${base} bg-red-50 text-red-500`}>
        <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
        异常
      </span>
    );
  }
  if (task.lastStatus === 'ok') {
    return (
      <span className={`${base} bg-primary/10 text-primary`}>
        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
        正常
      </span>
    );
  }
  return (
    <span className={`${base} bg-bg-secondary text-fg-muted`}>
      <span className="h-1.5 w-1.5 rounded-full bg-fg-muted" />
      待执行
    </span>
  );
}

function SummaryCard({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="anim-fade-in-up rounded-lg border border-line bg-bg-secondary/60 px-4 py-3">
      <div className="text-[11px] text-fg-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${accent ? 'text-red-500' : 'text-fg'}`}>
        {value}
      </div>
    </div>
  );
}

export default function SchedulerPage() {
  const tasks = listTasks();
  const systemCount = tasks.filter((t) => t.source === 'system').length;
  const pluginCount = tasks.length - systemCount;
  const errorCount = tasks.filter((t) => t.errorCount > 0).length;

  return (
    <div className="space-y-5">
      <div className="anim-fade-in-down flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <AlarmClock className="h-5 w-5 text-primary" />
            定时任务
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            系统级调度器统一节拍 {SCHEDULER_TICK_MS / 1000} 秒 系统模块与插件都通过接口注册任务
          </p>
        </div>
        <RefreshButton />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryCard label="任务总数" value={tasks.length} />
        <SummaryCard label="系统任务" value={systemCount} />
        <SummaryCard label="插件任务" value={pluginCount} />
        <SummaryCard label="执行异常" value={errorCount} accent={errorCount > 0} />
      </div>

      {tasks.length === 0 ? (
        <div className="anim-fade-in-up rounded-lg border border-dashed border-line bg-bg-secondary/40 px-4 py-12 text-center text-sm text-fg-muted">
          <Timer className="mx-auto mb-2 h-6 w-6 opacity-60" />
          暂无已注册的定时任务
        </div>
      ) : (
        <div className="anim-fade-in-up overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="sticky top-0 z-10 bg-bg-secondary text-left text-xs text-fg-muted shadow-[0_1px_0_var(--color-border)]">
              <tr className="border-b border-line">
                <th className="px-4 py-3 font-medium">任务</th>
                <th className="px-4 py-3 font-medium">来源</th>
                <th className="px-4 py-3 font-medium">间隔</th>
                <th className="px-4 py-3 font-medium">上次执行</th>
                <th className="px-4 py-3 font-medium">耗时</th>
                <th className="px-4 py-3 font-medium">执行 / 失败</th>
                <th className="px-4 py-3 font-medium">下次执行</th>
                <th className="px-4 py-3 font-medium">状态</th>
              </tr>
            </thead>
            <tbody className="stagger divide-y divide-line">
              {tasks.map((task) => (
                <tr key={task.id} className="transition-colors duration-200 hover:bg-bg-secondary/70">
                  <td className="px-4 py-3">
                    <div className="font-medium">{task.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-fg-muted">{task.id}</div>
                    {task.description ? (
                      <div className="mt-1 max-w-[360px] text-[11px] text-fg-muted">{task.description}</div>
                    ) : null}
                    {task.lastError ? (
                      <div className="mt-1 max-w-[360px] truncate text-[11px] text-red-500">
                        最近错误：{task.lastError}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-md bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                      {sourceLabel(task.source)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-fg-muted">{formatInterval(task.intervalSeconds)}</td>
                  <td className="px-4 py-3 text-xs text-fg-muted">{formatTime(task.lastRunAt)}</td>
                  <td className="px-4 py-3 text-xs tabular-nums text-fg-muted">
                    {formatDuration(task.lastDurationMs)}
                  </td>
                  <td className="px-4 py-3 text-xs tabular-nums text-fg-muted">
                    {task.runCount} / {task.errorCount}
                  </td>
                  <td className="px-4 py-3 text-xs text-fg-muted">{formatTime(task.nextRunAt)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge task={task} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-fg-muted">
        数据为本次渲染时的快照 点击右上角刷新重新读取 小于节拍的任务按 20 秒执行
      </p>
    </div>
  );
}
