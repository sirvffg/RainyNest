'use client';

// app/console/system/scheduler/SchedulerLive.tsx — 定时任务实时看板（SSE 推送）
// 服务端首屏渲染初始快照，客户端建立 EventSource 后每 2 秒接收一次最新任务状态，
// 无需手动刷新页面；断线由浏览器自动重连，这里只展示连接状态。
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Activity, AlarmClock, FileText, Moon, RefreshCw, Timer, Wifi, WifiOff, X } from 'lucide-react';
import type { SchedulerTaskInfo } from '@/lib/plugin/types';
import type { SchedulerStatus } from '@/lib/scheduler';

interface Props {
  initialTasks: SchedulerTaskInfo[];
  initialStatus: SchedulerStatus;
  /** 调度节拍（毫秒），由服务端注入，避免前后端常量漂移 */
  tickMs: number;
}

/** /api/console/system/scheduler/log 返回结构 */
interface TaskLogSnapshot {
  taskId: string;
  fileName: string;
  exists: boolean;
  size: number;
  updatedAt: string | null;
  content: string;
  truncated: boolean;
}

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

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function sourceLabel(source: string): string {
  if (source === 'system') return '系统';
  if (source.startsWith('plugin:')) return `插件 · ${source.slice(7)}`;
  return source;
}

function StatusBadge({ task }: { task: SchedulerTaskInfo }) {
  const base = 'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium';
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
    <div className="anim-fade-in-up rounded-lg border border-line bg-bg-secondary/60 px-4 py-3 transition-colors duration-300">
      <div className="text-[11px] text-fg-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${accent ? 'text-red-500' : 'text-fg'}`}>
        {value}
      </div>
    </div>
  );
}

export default function SchedulerLive({ initialTasks, initialStatus, tickMs }: Props) {
  const [tasks, setTasks] = useState<SchedulerTaskInfo[]>(initialTasks);
  const [status, setStatus] = useState<SchedulerStatus>(initialStatus);
  const [connected, setConnected] = useState(false);
  // 本地秒表：让「心跳 N 秒前」持续走动，不必依赖推送触发重渲染
  const [, setClock] = useState(0);

  // 日志抽屉：点任务 id 打开，打开期间每 3 秒拉一次最新日志
  const [logTaskId, setLogTaskId] = useState<string | null>(null);
  const [logData, setLogData] = useState<TaskLogSnapshot | null>(null);
  const [logRefresh, setLogRefresh] = useState(0);

  useEffect(() => {
    if (!logTaskId) {
      setLogData(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(
          `/api/console/system/scheduler/log?taskId=${encodeURIComponent(logTaskId)}`,
          { cache: 'no-store' }
        );
        const data = (await res.json()) as TaskLogSnapshot;
        if (!cancelled && res.ok) setLogData(data);
      } catch {
        /* 单次失败忽略，等下一次轮询 */
      }
    };
    void load();
    const id = setInterval(load, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [logTaskId, logRefresh]);

  // Esc 关闭日志抽屉
  useEffect(() => {
    if (!logTaskId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLogTaskId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logTaskId]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/console/system/scheduler/stream');
    es.onopen = () => setConnected(true);
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          tasks?: SchedulerTaskInfo[];
          status?: SchedulerStatus;
        };
        if (Array.isArray(data.tasks)) setTasks(data.tasks);
        if (data.status) setStatus(data.status);
      } catch {
        /* 忽略注释心跳 */
      }
    };
    // 断线由浏览器按 retry 自动重连，这里只更新连接状态
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, []);

  useEffect(() => {
    const id = setInterval(() => setClock((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const systemCount = tasks.filter((t) => t.source === 'system').length;
  const pluginCount = tasks.length - systemCount;
  const errorCount = tasks.filter((t) => t.errorCount > 0).length;

  // 表格横向拖拽：窗口变窄出现溢出时 按住鼠标左右拖动即可查看完整内容
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableDrag = useRef({ down: false, moved: false, startX: 0, startLeft: 0 });

  function handleTablePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    if (!el || e.pointerType !== 'mouse' || el.scrollWidth <= el.clientWidth) return;
    tableDrag.current = { down: true, moved: false, startX: e.clientX, startLeft: el.scrollLeft };
  }

  function handleTablePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    const drag = tableDrag.current;
    if (!el || !drag.down) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved) {
      // 小位移仍视为点击 避免误伤
      if (Math.abs(dx) < 4) return;
      drag.moved = true;
      el.setPointerCapture(e.pointerId);
      el.style.userSelect = 'none';
      el.style.cursor = 'grabbing';
    }
    el.scrollLeft = drag.startLeft - dx;
  }

  function endTableDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    const drag = tableDrag.current;
    if (!el || !drag.down) return;
    if (drag.moved) {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.style.userSelect = '';
      el.style.cursor = '';
    }
    drag.down = false;
    drag.moved = false;
  }

  // 心跳超过 3 个节拍未更新，说明调度器当前没在走（进程挂起或已停止）
  const heartbeatAgo = status.lastTickAt
    ? Math.max(0, Math.round((Date.now() - new Date(status.lastTickAt).getTime()) / 1000))
    : null;
  const heartbeatHealthy = heartbeatAgo !== null && heartbeatAgo <= (tickMs / 1000) * 3;
  // 抽屉里用最新快照里的任务名，任务被卸载后也能显示 id
  const logTask = logTaskId ? tasks.find((t) => t.id === logTaskId) ?? null : null;

  return (
    <div className="space-y-5">
      <div className="anim-fade-in-down flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <AlarmClock className="h-5 w-5 text-primary" />
            定时任务
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            系统级调度器统一节拍 {tickMs / 1000} 秒 系统模块与插件都通过接口注册任务
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors duration-300 ${
            connected
              ? 'border-primary/30 bg-primary/10 text-primary'
              : 'border-line bg-bg-secondary text-fg-muted'
          }`}
        >
          {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {connected ? '实时推送中' : '连接中断 正在重连'}
        </span>
      </div>

      <div
        className={`anim-fade-in-up flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border px-4 py-2.5 text-xs transition-colors duration-500 ${
          heartbeatHealthy
            ? 'border-line bg-bg-secondary/40 text-fg-muted'
            : 'border-amber-300/70 bg-amber-50/60 text-amber-700'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              heartbeatHealthy ? 'animate-pulse bg-primary' : 'bg-amber-500'
            }`}
          />
          调度器心跳
          <span
            suppressHydrationWarning
            className="font-medium tabular-nums text-fg"
          >
            {heartbeatAgo === null ? '未启动' : `${heartbeatAgo} 秒前`}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5" />
          已完成 <span className="tabular-nums">{status.tickCount}</span> 个节拍
        </span>
        {status.lastSuspendSeconds !== null ? (
          <span className="inline-flex items-center gap-1.5">
            <Moon className="h-3.5 w-3.5" />
            最近一次停摆 <span className="tabular-nums">{status.lastSuspendSeconds}</span> 秒 唤醒后已自动补跑
          </span>
        ) : null}
        {status.skippedTicks > 0 ? (
          <span className="tabular-nums">累计跳过 {status.skippedTicks} 个节拍</span>
        ) : null}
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
        <div
          ref={tableScrollRef}
          onPointerDown={handleTablePointerDown}
          onPointerMove={handleTablePointerMove}
          onPointerUp={endTableDrag}
          onPointerCancel={endTableDrag}
          className="anim-fade-in-up overflow-x-auto rounded-lg border border-line [scrollbar-width:thin]"
        >
          <table className="w-full min-w-[1080px] text-sm">
            <thead className="sticky top-0 z-10 bg-bg-secondary text-left text-xs text-fg-muted shadow-[0_1px_0_var(--color-border)]">
              <tr className="border-b border-line">
                <th className="whitespace-nowrap px-4 py-3 font-medium">任务</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">来源</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">间隔</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">上次执行</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">耗时</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">今日执行 / 失败</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">下次执行</th>
                <th className="whitespace-nowrap px-4 py-3 text-center font-medium">状态</th>
              </tr>
            </thead>
            <tbody className="stagger divide-y divide-line">
              {tasks.map((task) => (
                <tr
                  key={task.id}
                  className="transition-colors duration-200 hover:bg-bg-secondary/70"
                >
                  <td className="px-4 py-3">
                    <div className="whitespace-nowrap font-medium">{task.name}</div>
                    <button
                      type="button"
                      onClick={() => setLogTaskId(task.id)}
                      title="查看执行日志"
                      className="mt-0.5 flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-fg-muted transition-colors duration-200 hover:text-primary"
                    >
                      <FileText className="h-3 w-3" />
                      {task.id}
                    </button>
                    {task.description ? (
                      <div
                        className="mt-1 max-w-[420px] truncate text-[11px] text-fg-muted"
                        title={task.description}
                      >
                        {task.description}
                      </div>
                    ) : null}
                    {task.lastError ? (
                      <div className="mt-1 max-w-[420px] truncate text-[11px] text-red-500" title={task.lastError}>
                        最近错误：{task.lastError}
                      </div>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-center align-middle">
                    <span className="inline-flex whitespace-nowrap rounded-md bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                      {sourceLabel(task.source)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-center align-middle text-xs text-fg-muted">
                    {formatInterval(task.intervalSeconds)}
                  </td>
                  <td suppressHydrationWarning className="whitespace-nowrap px-4 py-3 text-center align-middle text-xs text-fg-muted">
                    {formatTime(task.lastRunAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-center align-middle text-xs tabular-nums text-fg-muted">
                    {formatDuration(task.lastDurationMs)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-center align-middle text-xs tabular-nums text-fg-muted">
                    {task.runCount} / {task.errorCount}
                  </td>
                  <td suppressHydrationWarning className="whitespace-nowrap px-4 py-3 text-center align-middle text-xs text-fg-muted">
                    {formatTime(task.nextRunAt)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-center align-middle">
                    <StatusBadge task={task} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-fg-muted">
        数据由 SSE 实时推送 每 2 秒自动更新 无需手动刷新 小于节拍的任务按 {tickMs / 1000} 秒执行
        执行次数按天统计 每天零点自动清零 上次执行结果持久化保存 进程重启后恢复
        系统睡眠或进程挂起后唤醒当轮会自动补跑到期任务 错过的节拍不逐拍追赶
        点任务 id 可查看当天执行日志 单个日志超过 3MB 自动清空
      </p>

      {logTaskId ? (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
          <div
            className="anim-fade-in absolute inset-0 bg-black/30"
            onClick={() => setLogTaskId(null)}
          />
          <aside className="anim-slide-in-right relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-line bg-bg shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">
                  {logTask?.name ?? logTaskId} 执行日志
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-fg-muted">{logTaskId}</div>
                <div className="mt-1 truncate text-[11px] text-fg-muted">
                  {logData
                    ? logData.exists
                      ? `${logData.fileName} · ${formatSize(logData.size)} · 更新于 ${formatTime(logData.updatedAt)}`
                      : `${logData.fileName} · 今天还没有执行记录`
                    : '读取中'}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLogRefresh((v) => v + 1)}
                  title="立即刷新"
                  className="rounded-md p-1.5 text-fg-muted transition-colors duration-200 hover:bg-bg-secondary hover:text-fg"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setLogTaskId(null)}
                  title="关闭"
                  className="rounded-md p-1.5 text-fg-muted transition-colors duration-200 hover:bg-bg-secondary hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>
            <div className="flex-1 overflow-auto bg-bg-secondary/30">
              <pre className="whitespace-pre-wrap break-all p-4 font-mono text-[11px] leading-relaxed text-fg-muted">
                {logData?.exists ? logData.content : '暂无日志'}
              </pre>
            </div>
            <footer className="border-t border-line px-4 py-2 text-[11px] text-fg-muted">
              打开期间每 3 秒自动刷新 日志按天存放 只保留一天
            </footer>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
