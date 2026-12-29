// lib/scheduler/index.ts — 系统级定时任务调度器
// 统一节拍（20 秒）驱动全部注册任务：系统模块与插件都通过 registerTask 注册，
// 任务元信息与运行状态通过 listTasks 读取（插件后台/接口可直接展示）。
// 状态挂在 globalThis 上，避免开发模式热更新时重复起计时器或丢失任务。
//
// 执行模型：自校正 setTimeout 循环（不是 setInterval）。setInterval 在系统睡眠、
// 调试断点、进程挂起期间不会补发回调，唤醒后错过的节拍会永久丢失，导致「20 秒任务
// 几小时没执行」。这里每轮结束按当前时间重排下一次，并检测单轮间隔异常：一旦发现
// 进程曾被挂起，唤醒当轮立刻把全部到期任务各补跑一次，不逐拍追赶，避免连环风暴。
import type { SchedulerTaskInfo, SchedulerTaskStatus } from '@rainynest/plugin-types';
import { db } from '../prisma';
import {
  appendTaskLog,
  cleanupTaskLogs,
  createTaskLogContext,
  formatTaskDetails,
  runInTaskLogContext,
  summarizeResult,
  summarizeStack,
} from './log';

/** 调度节拍：所有任务的检查间隔 */
export const SCHEDULER_TICK_MS = 20_000;

/** 任务最小间隔：小于节拍的值会被抬到节拍，实际执行粒度即 20 秒 */
export const MIN_INTERVAL_SECONDS = SCHEDULER_TICK_MS / 1000;

/** 时钟跳变判定：单轮间隔超过 3 个节拍即认为进程曾被挂起（睡眠、断点、长时间同步阻塞） */
const CLOCK_JUMP_MS = SCHEDULER_TICK_MS * 3;

/** 单任务执行超时：handler 挂死时强制判定失败，避免 running 永久为 true 导致任务再也不跑 */
const TASK_TIMEOUT_MS = 60_000;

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

/** 调度器自身健康状态：用于后台展示心跳，区分「任务没到点」与「调度器没在走」 */
export interface SchedulerStatus {
  /** 调度器启动时间 */
  startedAt: string | null;
  /** 最近一次节拍时间 */
  lastTickAt: string | null;
  /** 已执行的节拍总数 */
  tickCount: number;
  /** 因进程挂起被跳过的节拍数 */
  skippedTicks: number;
  /** 最近一次检测到的挂起时长（秒），从未挂起则为 null */
  lastSuspendSeconds: number | null;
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
  /** 从数据库回填历史统计的任务；执行写回前先等它完成，避免把累计次数覆盖成本次进程的计数 */
  hydrate: Promise<void> | null;
}

interface SchedulerState {
  tasks: SchedulerTask[];
  timer: ReturnType<typeof setTimeout> | null;
  startedAt: number | null;
  lastTickAt: number | null;
  tickCount: number;
  skippedTicks: number;
  lastSuspendSeconds: number | null;
  /** 当前统计日期（YYYY-MM-DD）：用于检测跨天并清零执行次数 */
  dayKey: string | null;
}

const g = globalThis as unknown as { __rnSchedulerState?: SchedulerState };

function state(): SchedulerState {
  if (!g.__rnSchedulerState) {
    g.__rnSchedulerState = {
      tasks: [],
      timer: null,
      startedAt: null,
      lastTickAt: null,
      tickCount: 0,
      skippedTicks: 0,
      lastSuspendSeconds: null,
      dayKey: todayKey(),
    };
  }
  return g.__rnSchedulerState;
}

/** 本地日期键（YYYY-MM-DD）：执行次数按此维度统计，跨天自动归零 */
function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 清除所有任务的当日计数（跨天时调用，下次执行会写回新的 statDate） */
function resetDailyCounters(): void {
  for (const task of state().tasks) {
    task.runCount = 0;
    task.errorCount = 0;
  }
}

function normalizeInterval(seconds: number): number {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return MIN_INTERVAL_SECONDS;
  return Math.max(MIN_INTERVAL_SECONDS, Math.round(value));
}

/**
 * 从数据库回填执行记录（进程重启后恢复）。
 * 次数只在同一天内回填，跨天视为新的一天从 0 开始；本次进程已产生结果时也不回填。
 */
async function hydrateTask(task: SchedulerTask): Promise<void> {
  try {
    const row = await db.schedulerTaskState.findUnique({ where: { id: task.id } });
    if (!row) return;
    if (task.runCount > 0 || task.lastRunAt !== null) return;
    // 仅回填当天的次数，历史日期的计数已经过期
    if (row.statDate === todayKey()) {
      task.runCount = row.runCount;
      task.errorCount = row.errorCount;
    }
    task.lastStatus = (row.lastStatus as SchedulerTaskStatus | null) ?? null;
    task.lastRunAt = row.lastRunAt ? row.lastRunAt.getTime() : null;
    task.lastDurationMs = row.lastDurationMs;
    task.lastError = row.lastError;
  } catch (err) {
    console.error(`[Scheduler] 回填任务记录失败 ${task.id}:`, err);
  }
}

/** 执行结束后把执行记录写回数据库；失败只记日志，不影响调度 */
async function persistTask(task: SchedulerTask): Promise<void> {
  const data = {
    name: task.name,
    source: task.source,
    intervalSeconds: task.intervalSeconds,
    runCount: task.runCount,
    errorCount: task.errorCount,
    statDate: todayKey(),
    lastStatus: task.lastStatus,
    lastRunAt: task.lastRunAt ? new Date(task.lastRunAt) : null,
    lastDurationMs: task.lastDurationMs,
    lastError: task.lastError,
    nextRunAt: new Date(task.nextRunAt),
  };
  try {
    await db.schedulerTaskState.upsert({
      where: { id: task.id },
      update: data,
      create: { id: task.id, ...data },
    });
  } catch (err) {
    console.error(`[Scheduler] 写入任务记录失败 ${task.id}:`, err);
  }
}

async function executeTask(task: SchedulerTask): Promise<void> {
  task.running = true;
  // 先推进下次执行时间：长任务不会在同一节拍重复触发
  task.nextRunAt = Date.now() + task.intervalSeconds * 1000;
  const startedAt = Date.now();
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let result: unknown;
  let failure: unknown = null;
  // 明细收集器：handler 内调 taskDetail 的记录会随本次执行一起写进日志
  const logCtx = createTaskLogContext();
  try {
    result = await Promise.race([
      runInTaskLogContext(logCtx, () => Promise.resolve().then(() => task.handler())),
      new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(
          () => reject(new Error(`执行超时（超过 ${TASK_TIMEOUT_MS / 1000} 秒未返回）`)),
          TASK_TIMEOUT_MS
        );
        timeoutTimer.unref?.();
      }),
    ]);
    task.lastStatus = 'ok';
    task.lastError = null;
  } catch (err) {
    failure = err;
    task.lastStatus = 'error';
    task.errorCount += 1;
    task.lastError = err instanceof Error ? err.message : String(err);
    console.error(`[Scheduler] ✗ ${task.id} 执行失败:`, err);
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    task.running = false;
    task.runCount += 1;
    task.lastRunAt = startedAt;
    task.lastDurationMs = Date.now() - startedAt;
    // 执行日志落 data/logs/scheduler/<taskId>-<日期>.log（系统与插件任务同一格式）
    const details = logCtx.lines.length > 0 ? `\n${formatTaskDetails(logCtx.lines)}` : '';
    if (task.lastStatus === 'ok') {
      const summary = summarizeResult(result);
      void appendTaskLog(
        task.id,
        `[完成] ${task.name} 耗时 ${task.lastDurationMs} ms${summary ? ` 结果 ${summary}` : ' 无返回值'}${details}`
      );
    } else {
      const stack = summarizeStack(failure);
      void appendTaskLog(
        task.id,
        `[失败] ${task.name} 耗时 ${task.lastDurationMs} ms 错误 ${task.lastError}${stack ? `\n${stack}` : ''}${details}`
      );
    }
    // 先等回填完成再写回，保证库里是「历史累计 + 本次」而不是把历史覆盖掉
    if (task.hydrate) await task.hydrate;
    void persistTask(task);
  }
}

function runDueTasks(): void {
  const now = Date.now();
  for (const task of [...state().tasks]) {
    // nextRunAt 已过期说明到点（含睡眠唤醒后错过的），running 中的跳过本轮
    if (task.running || now < task.nextRunAt) continue;
    void executeTask(task);
  }
}

function scheduleNextTick(): void {
  const s = state();
  s.timer = setTimeout(tick, SCHEDULER_TICK_MS);
  s.timer.unref?.();
}

function tick(): void {
  const s = state();
  const now = Date.now();
  const gap = s.lastTickAt === null ? 0 : now - s.lastTickAt;

  if (gap > CLOCK_JUMP_MS) {
    // 进程被挂起（系统睡眠 / 调试断点 / 超长同步阻塞）：错过的节拍不逐拍追赶，
    // 本轮只让到期任务各补跑一次，防止唤醒瞬间连环执行压垮服务
    const skipped = Math.max(1, Math.floor(gap / SCHEDULER_TICK_MS) - 1);
    s.skippedTicks += skipped;
    s.lastSuspendSeconds = Math.round(gap / 1000);
    console.warn(
      `[Scheduler] 检测到调度停摆 ${Math.round(gap / 1000)} 秒（约跳过 ${skipped} 个节拍），本轮立即补跑到期任务`
    );
  }

  s.lastTickAt = now;
  s.tickCount += 1;

  // 跨天清零：执行次数按天统计，零点后的第一拍把当日计数归零
  const key = todayKey();
  if (s.dayKey !== key) {
    s.dayKey = key;
    resetDailyCounters();
    console.log(`[Scheduler] 已进入 ${key}，执行次数已按天清零`);
  }

  runDueTasks();
  scheduleNextTick();
}

/** 启动节拍器（幂等） */
export function startScheduler(): void {
  const s = state();
  if (s.timer) return;
  s.startedAt = Date.now();
  s.lastTickAt = Date.now();
  // 启动时先跑一轮：runOnStart 注册的任务无需等待首个节拍
  runDueTasks();
  scheduleNextTick();
  // 清掉超过一天的旧日志（之后由每次写日志顺带清理）
  void cleanupTaskLogs();
  console.log(`[Scheduler] 调度器已启动（节拍 ${SCHEDULER_TICK_MS / 1000} 秒）`);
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
  let task: SchedulerTask;
  if (existing) {
    existing.name = options.name;
    existing.description = options.description;
    existing.source = source;
    existing.intervalSeconds = intervalSeconds;
    existing.handler = options.handler;
    existing.nextRunAt = nextRunAt;
    task = existing;
  } else {
    task = {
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
      hydrate: null,
    };
    s.tasks.push(task);
  }

  // 回填历史统计（重启后恢复执行记录）；重复注册已执行过的任务不会覆盖本次数据
  task.hydrate = hydrateTask(task);

  startScheduler();
  // runOnStart：注册后立即在微任务里跑一次（不必等待下一个节拍）
  if (options.runOnStart) void Promise.resolve().then(runDueTasks);
  return () => unregisterTask(id);
}

/** 取消单个任务；不动数据库记录，插件重装后可继续沿用历史统计 */
export function unregisterTask(id: string): void {
  const s = state();
  const index = s.tasks.findIndex((t) => t.id === id);
  if (index >= 0) s.tasks.splice(index, 1);
}

/** 按来源批量取消（插件重载/卸载时清理其注册的任务）；数据库记录保留，重载后历史不丢 */
export function unregisterTasksBySource(source: string): void {
  const s = state();
  for (let i = s.tasks.length - 1; i >= 0; i--) {
    if (s.tasks[i].source === source) s.tasks.splice(i, 1);
  }
}

/** 调度器心跳快照：页面可据此判断调度器是否还在走 */
export function getSchedulerStatus(): SchedulerStatus {
  const s = state();
  return {
    startedAt: s.startedAt ? new Date(s.startedAt).toISOString() : null,
    lastTickAt: s.lastTickAt ? new Date(s.lastTickAt).toISOString() : null,
    tickCount: s.tickCount,
    skippedTicks: s.skippedTicks,
    lastSuspendSeconds: s.lastSuspendSeconds,
  };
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
