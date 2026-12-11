// lib/scheduler/index.ts — 系统级定时任务调度器
// 统一节拍（20 秒）驱动全部注册任务：系统模块与插件都通过 registerTask 注册，
// 任务元信息与运行状态通过 listTasks 读取（插件后台/接口可直接展示）。
// 状态挂在 globalThis 上，避免开发模式热更新时重复起计时器或丢失任务。
import type { SchedulerTaskInfo, SchedulerTaskStatus } from '@rainynest/plugin-types';

/** 调度节拍：所有任务的检查间隔 */
export const SCHEDULER_TICK_MS = 20_000;

/** 任务最小间隔：小于节拍的值会被抬到节拍，实际执行粒度即 20 秒 */
export const MIN_INTERVAL_SECONDS = SCHEDULER_TICK_MS / 1000;

export interface RegisterTaskOptions {
  /** 任务唯一标识；缺省由 source + name 生成，同 id 重复注册视为更新 */
  id?: string;
  name: string;
  description?: string;
  /** 执行间隔（秒）；小于 20 秒按 20 秒处理 */
  intervalSeconds: number;
  /** 注册后立即执行一次 */
  runOnStart?: boolean;
  /** 任务来源：system（宿主内置）或 plugin:<slug>（插件） */
  source?: string;
  handler: () => unknown | Promise<unknown>;
}

interface SchedulerTask {
  id: string;
  name: string;
  description?: string;
  source: string;
  intervalSeconds: number;
  handler: () => unknown | Promise<unknown>;
  running: boolean;
  runCount: number;
  errorCount: number;
  lastStatus: SchedulerTaskStatus | null;
  lastRunAt: number | null;
  lastDurationMs: number | null;
  lastError: string | null;
  nextRunAt: number;
}

interface SchedulerState {
  tasks: SchedulerTask[];
  timer: ReturnType<typeof setInterval> | null;
}

const g = globalThis as unknown as { __rnSchedulerState?: SchedulerState };

function state(): SchedulerState {
  if (!g.__rnSchedulerState) g.__rnSchedulerState = { tasks: [], timer: null };
  return g.__rnSchedulerState;
}

function normalizeInterval(seconds: number): number {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return MIN_INTERVAL_SECONDS;
  return Math.max(MIN_INTERVAL_SECONDS, Math.round(value));
}

async function executeTask(task: SchedulerTask): Promise<void> {
  task.running = true;
  // 先推进下次执行时间：长任务不会在同一节拍重复触发
  task.nextRunAt = Date.now() + task.intervalSeconds * 1000;
  const startedAt = Date.now();
  try {
    await task.handler();
    task.lastStatus = 'ok';
    task.lastError = null;
  } catch (err) {
    task.lastStatus = 'error';
    task.errorCount += 1;
    task.lastError = err instanceof Error ? err.message : String(err);
    console.error(`[Scheduler] ✗ ${task.id} 执行失败:`, err);
  } finally {
    task.running = false;
    task.runCount += 1;
    task.lastRunAt = startedAt;
    task.lastDurationMs = Date.now() - startedAt;
  }
}

function runDueTasks(): void {
  const now = Date.now();
  for (const task of [...state().tasks]) {
    if (task.running || now < task.nextRunAt) continue;
    void executeTask(task);
  }
}

/** 启动节拍器（幂等） */
export function startScheduler(): void {
  const s = state();
  if (s.timer) return;
  s.timer = setInterval(runDueTasks, SCHEDULER_TICK_MS);
  s.timer.unref?.();
  console.log(`[Scheduler] 调度器已启动（节拍 ${SCHEDULER_TICK_MS / 1000} 秒）`);
  // 启动时先跑一轮：runOnStart 注册的任务无需等待首个节拍
  void runDueTasks();
}

/** 注册任务；返回取消注册函数。同 id 重复注册会覆盖处理器与间隔并保留运行统计 */
export function registerTask(options: RegisterTaskOptions): () => void {
  const s = state();
  const source = options.source ?? 'system';
  const id = options.id ?? `${source}:${options.name}`;
  const intervalSeconds = normalizeInterval(options.intervalSeconds);
  const now = Date.now();
  const nextRunAt = options.runOnStart ? now : now + intervalSeconds * 1000;

  const existing = s.tasks.find((t) => t.id === id);
  if (existing) {
    existing.name = options.name;
    existing.description = options.description;
    existing.source = source;
    existing.intervalSeconds = intervalSeconds;
    existing.handler = options.handler;
    existing.nextRunAt = nextRunAt;
  } else {
    s.tasks.push({
      id,
      name: options.name,
      description: options.description,
      source,
      intervalSeconds,
      handler: options.handler,
      running: false,
      runCount: 0,
      errorCount: 0,
      lastStatus: null,
      lastRunAt: null,
      lastDurationMs: null,
      lastError: null,
      nextRunAt,
    });
  }

  startScheduler();
  // runOnStart：注册后立即在微任务里跑一次（不必等待下一个节拍）
  if (options.runOnStart) void Promise.resolve().then(runDueTasks);
  return () => unregisterTask(id);
}

/** 取消单个任务 */
export function unregisterTask(id: string): void {
  const s = state();
  const index = s.tasks.findIndex((t) => t.id === id);
  if (index >= 0) s.tasks.splice(index, 1);
}

/** 按来源批量取消（插件重载/卸载时清理其注册的任务） */
export function unregisterTasksBySource(source: string): void {
  const s = state();
  for (let i = s.tasks.length - 1; i >= 0; i--) {
    if (s.tasks[i].source === source) s.tasks.splice(i, 1);
  }
}

/** 任务快照：可直接序列化返回给前端/插件 */
export function listTasks(): SchedulerTaskInfo[] {
  return [...state().tasks]
    .sort((a, b) => (a.source === b.source ? a.name.localeCompare(b.name) : a.source.localeCompare(b.source)))
    .map((task) => ({
      id: task.id,
      name: task.name,
      description: task.description,
      source: task.source,
      intervalSeconds: task.intervalSeconds,
      running: task.running,
      runCount: task.runCount,
      errorCount: task.errorCount,
      lastStatus: task.lastStatus,
      lastRunAt: task.lastRunAt ? new Date(task.lastRunAt).toISOString() : null,
      lastDurationMs: task.lastDurationMs,
      lastError: task.lastError,
      nextRunAt: new Date(task.nextRunAt).toISOString(),
    }));
}
