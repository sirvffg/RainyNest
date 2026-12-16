// lib/link/scheduler.ts — 友链定时检测（注册到系统级调度器，可在后台「定时任务」查看）
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { registerTask } from '@/lib/scheduler';
import { checkLink } from './verify';

export const LINK_CHECK_TASK_ID = 'system:link-verify';

/** 同一链接的检测间隔：超过该时长才会被自动重新检测 */
const CHECK_INTERVAL_HOURS = 24;
/** 单轮最多检测的链接数，避免一次打满外网请求 */
const BATCH_SIZE = 10;

export interface LinkCheckBatchResult {
  checked: number;
  accessible: number;
  inaccessible: number;
}

/** 挑出到期未检测的链接逐个检测，并把结果写回 */
export async function runLinkCheckBatch(limit = BATCH_SIZE): Promise<LinkCheckBatchResult> {
  const cutoff = new Date(Date.now() - CHECK_INTERVAL_HOURS * 3600 * 1000);
  const due = await db.link.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ checkedAt: null }, { checkedAt: { lt: cutoff } }],
    },
    orderBy: [{ checkedAt: 'asc' }],
    take: limit,
    select: { id: true, url: true, backlinkScanUrl: true },
  });
  if (due.length === 0) return { checked: 0, accessible: 0, inaccessible: 0 };

  const site = await getSiteSetting();
  const result: LinkCheckBatchResult = { checked: 0, accessible: 0, inaccessible: 0 };

  for (const link of due) {
    const check = await checkLink(link.url, {
      backlinkScanUrl: link.backlinkScanUrl,
      siteUrl: site.url,
    });
    await db.link.update({
      where: { id: link.id },
      data: {
        checkState: check.checkState,
        checkStatusCode: check.statusCode,
        checkFinalUrl: check.finalUrl,
        checkError: check.error,
        checkedAt: new Date(),
        backlinkState: check.backlinkState,
        backlinkMatchedUrl: check.backlinkMatchedUrl,
        backlinkCheckedAt: link.backlinkScanUrl ? new Date() : null,
      },
    });
    result.checked += 1;
    if (check.checkState === 'ACCESSIBLE') result.accessible += 1;
    else result.inaccessible += 1;
  }

  return result;
}

/** 把检测任务注册进系统调度器（每 30 分钟检查一次，单轮最多 10 条） */
export function startLinkScheduler(): void {
  registerTask({
    id: LINK_CHECK_TASK_ID,
    name: '友链检测',
    description: '检测友链可达性与反链状态，每轮最多 10 条，单条 24 小时内不重复检测',
    intervalSeconds: 30 * 60,
    source: 'system',
    handler: () => runLinkCheckBatch(),
  });
  console.log('[Scheduler] 友链检测任务已注册（每 30 分钟检查）');
}
