// lib/scheduler/log.ts — 定时任务运行日志（按天落文件，只保留一天）
// 系统任务与插件任务都经 executeTask 走这里，格式统一：
//   data/logs/scheduler/<taskId>-<YYYY-MM-DD>.log
// 每次执行写一段（完成/失败 + 耗时 + 结果摘要，下面跟逐条明细），排查「任务没跑 / 空跑 /
// 报错 / 具体处理了哪些条目」直接看文件即可，不用翻控制台历史。
import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { schedulerLogsDir } from '../paths';

/** 日志保留时长：超过一天的文件在写入时顺带清理 */
const RETENTION_MS = 24 * 60 * 60 * 1000;
/** 清理节流：最多每小时扫一次目录，避免每次写日志都 readdir */
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
/** 单条结果 / 错误栈的截断长度 */
const RESULT_MAX = 800;
const STACK_MAX = 800;
/** 单次执行最多记录的明细条数：超大批次也会在 3MB 文件上限前被截断 */
const DETAIL_MAX = 500;
/** 单个日志文件上限：当天日志超过 3MB 直接清空重记 */
const MAX_FILE_BYTES = 3 * 1024 * 1024;
/** 后台查看日志时最多返回的尾部字节数，避免一次读回大文件 */
const READ_TAIL_BYTES = 200 * 1024;

let lastCleanupAt = 0;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地日期键（YYYY-MM-DD），与日志文件按天切分一致 */
function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 行首时间戳（本地时间，精确到毫秒） */
function timeStamp(d: Date): string {
  return `${dateKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(
    d.getMilliseconds()
  ).padStart(3, '0')}`;
}

/** 任务 id 转安全文件名（插件 id 含冒号与中文；含中文等需替换时追加短哈希，避免不同任务撞同一文件） */
function fileNameSafe(taskId: string): string {
  const sanitized = taskId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'task';
  // 冒号是任务 id 的常规分隔符，替换成下划线不产生歧义，保持文件名可读
  if (!/[^A-Za-z0-9._:-]/.test(taskId)) return sanitized;
  const hash = createHash('sha1').update(taskId).digest('hex').slice(0, 8);
  return `${sanitized}-${hash}`;
}

/** 某个任务在指定日期的日志文件路径 */
export function taskLogPath(taskId: string, when = new Date()): string {
  return path.join(schedulerLogsDir(), `${fileNameSafe(taskId)}-${dateKey(when)}.log`);
}

/** 把 handler 返回值压成一行摘要：JSON 优先，超长截断，空结果返回空串 */
export function summarizeResult(value: unknown): string {
  if (value === undefined || value === null) return '';
  let text: string;
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    text = String(value);
  }
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > RESULT_MAX ? `${flat.slice(0, RESULT_MAX)}…（共 ${flat.length} 字）` : flat;
}

/**
 * 追加一行任务日志；任何异常只打控制台，不影响调度执行。
 * 写入顺带触发过期的日志文件清理（每小时最多一次）；当天文件超过 3MB 时先清空再写。
 */
export async function appendTaskLog(taskId: string, line: string): Promise<void> {
  const now = new Date();
  const text = `${timeStamp(now)} ${line}\n`;
  try {
    const file = taskLogPath(taskId, now);
    await mkdir(path.dirname(file), { recursive: true });
    const info = await stat(file).catch(() => null);
    if (info && info.size > MAX_FILE_BYTES) {
      // 超过上限：清空当天日志，只留一行说明，避免单个文件无限膨胀
      await writeFile(file, `${timeStamp(now)} [清空] 当天日志超过 3MB，已重新记录\n`, 'utf8');
    } else {
      await appendFile(file, text, 'utf8');
    }
  } catch (err) {
    console.error(`[Scheduler] 写任务日志失败 ${taskId}:`, err);
  }
  void cleanupTaskLogs();
}

/** 后台查看单个任务的日志快照（只取尾部，避免一次读回大文件） */
export interface TaskLogSnapshot {
  taskId: string;
  /** 日志文件名（不含目录，便于页面展示） */
  fileName: string;
  exists: boolean;
  size: number;
  updatedAt: string | null;
  content: string;
  /** 内容是否被截断（只看尾部） */
  truncated: boolean;
}

export async function readTaskLog(taskId: string, when = new Date()): Promise<TaskLogSnapshot> {
  const file = taskLogPath(taskId, when);
  const fileName = path.basename(file);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    return { taskId, fileName, exists: false, size: 0, updatedAt: null, content: '', truncated: false };
  }
  const raw = await readFile(file, 'utf8').catch(() => '');
  const truncated = raw.length > READ_TAIL_BYTES;
  const content = truncated
    ? `… 内容过大，仅显示最后 ${READ_TAIL_BYTES / 1024} KB\n${raw.slice(-READ_TAIL_BYTES)}`
    : raw;
  return {
    taskId,
    fileName,
    exists: true,
    size: info.size,
    updatedAt: info.mtime.toISOString(),
    content,
    truncated,
  };
}

/** 清理超过一天的任务日志文件；目录不存在或删除失败都不抛出 */
export async function cleanupTaskLogs(): Promise<void> {
  const now = Date.now();
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now;
  try {
    const dir = schedulerLogsDir();
    const names = await readdir(dir);
    await Promise.all(
      names.map(async (name) => {
        const file = path.join(dir, name);
        const info = await stat(file).catch(() => null);
        if (!info?.isFile() || now - info.mtimeMs <= RETENTION_MS) return;
        await unlink(file).catch(() => undefined);
      })
    );
  } catch {
    // 目录尚未创建 / 无权限：忽略
  }
}

/** 失败栈摘要：只取前若干行，避免日志文件被长栈撑大 */
export function summarizeStack(err: unknown): string {
  if (!(err instanceof Error) || !err.stack) return '';
  const lines = err.stack.split('\n').slice(0, 6).join('\n');
  return lines.length > STACK_MAX ? `${lines.slice(0, STACK_MAX)}…` : lines;
}

/** 单次执行的明细收集器：handler 里调 taskDetail 的记录都收在这里，随本次日志一次写出 */
export interface TaskLogContext {
  lines: string[];
}

const context = new AsyncLocalStorage<TaskLogContext>();

/** 由调度器创建并在本次执行期间透传（并发任务各自独立，不会串日志） */
export function createTaskLogContext(): TaskLogContext {
  return { lines: [] };
}

export function runInTaskLogContext<T>(ctx: TaskLogContext, fn: () => Promise<T>): Promise<T> {
  return context.run(ctx, fn);
}

/** 当前是否处在某次定时任务执行里（手动 / 脚本直接调用时为 false） */
export function isInTaskLogContext(): boolean {
  return context.getStore() !== undefined;
}

/**
 * handler 内调用：记录一条执行明细（处理了哪个链接 / 哪个附件 / 哪篇文章）。
 * 不在定时任务上下文里调用（后台手动触发同一函数）时无任何副作用。
 */
export function taskDetail(line: string): void {
  const ctx = context.getStore();
  if (!ctx || ctx.lines.length > DETAIL_MAX) return;
  if (ctx.lines.length === DETAIL_MAX) {
    ctx.lines.push(`… 明细超过 ${DETAIL_MAX} 条，其余省略`);
    return;
  }
  ctx.lines.push(line);
}

/** 把明细拼成缩进的多行文本，附在本次执行摘要下面 */
export function formatTaskDetails(lines: string[]): string {
  return lines.map((line) => `  ${line}`).join('\n');
}

