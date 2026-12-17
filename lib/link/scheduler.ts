// lib/link/scheduler.ts — 友链定时任务：可达性/反链检测 + RSS 订阅抓取
// 参数（是否启用、间隔小时、每轮数量、是否检测反链）全部读取站点的「友链设置」
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { registerTask } from '@/lib/scheduler';
import { checkLink } from './verify';
import { runFeedFetchBatch } from './rss';

export const LINK_CHECK_TASK_ID = 'system:link-verify';
export const LINK_RSS_TASK_ID = 'system:link-rss';

export interface LinkCheckBatchResult {
  checked: number;
  accessible: number;
  inaccessible: number;
}

/** 挑出到期未检测的链接逐个检测，并把结果写回 */
export async function runLinkCheckBatch(limitOverride?: number): Promise<LinkCheckBatchResult> {
  const site = await getSiteSetting();
  const empty = { checked: 0, accessible: 0, inaccessible: 0 };
  if (!site.linkVerifyEnabled) return empty;

  const intervalHours = site.linkVerifyIntervalHours > 0 ? site.linkVerifyIntervalHours : 24;
  const limit = limitOverride ?? (site.linkVerifyMaxPerRun > 0 ? site.linkVerifyMaxPerRun : 50);
  const cutoff = new Date(Date.now() - intervalHours * 3600 * 1000);

  const due = await db.link.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ checkedAt: null }, { checkedAt: { lt: cutoff } }],
    },
    orderBy: [{ checkedAt: 'asc' }],
    take: limit,
    select: { id: true, url: true, backlinkScanUrl: true },
  });
  if (due.length === 0) return empty;

  const result: LinkCheckBatchResult = { ...empty };

  for (const link of due) {
    const check = await checkLink(link.url, {
      // 关闭反链检测时不扫对方页面，保留已有反链状态
      backlinkScanUrl: site.linkVerifyCheckBacklink ? link.backlinkScanUrl : null,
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
        ...(site.linkVerifyCheckBacklink && link.backlinkScanUrl
          ? {
              backlinkState: check.backlinkState,
              backlinkMatchedUrl: check.backlinkMatchedUrl,
              backlinkCheckedAt: new Date(),
            }
          : {}),
      },
    });
    result.checked += 1;
    if (check.checkState === 'ACCESSIBLE') result.accessible += 1;
    else result.inaccessible += 1;
  }

  return result;
}

/** 注册到系统级调度器：每 30 分钟醒一次，实际间隔与单轮数量按设置决定 */
export function startLinkScheduler(): void {
  registerTask({
    id: LINK_CHECK_TASK_ID,
    name: '友链检测',
    description: '按「友链设置」里的开关与间隔检测可达性与反链',
    intervalSeconds: 30 * 60,
    source: 'system',
    handler: () => runLinkCheckBatch(),
  });
  registerTask({
    id: LINK_RSS_TASK_ID,
    name: '友链订阅抓取',
    description: '按「友链设置」里的开关与间隔抓取友链 RSS 条目',
    intervalSeconds: 30 * 60,
    source: 'system',
    handler: () => runFeedFetchBatch(),
  });
  console.log('[Scheduler] 友链检测 / 订阅抓取任务已注册（每 30 分钟检查）');
}
