// lib/link/scheduler.ts — 友链定时任务：可达性/反链检测 + RSS 订阅抓取
// 参数（是否启用、间隔小时、每轮数量、是否检测反链）全部读取站点的「友链设置」
import 'server-only';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { registerTask } from '@/lib/scheduler';
import { appendTaskLog, isInTaskLogContext, taskDetail } from '@/lib/scheduler/log';
import { checkLink, resolveBacklinkSiteUrl } from './verify';
import { discoverBacklinkPage } from './backlink';
import { parseDiscoverPaths } from './discover-paths';
import { isLocalUrl } from './url';
import { runFeedFetchBatch } from './rss';

// 每轮最多为几个友链自动寻找友链页，避免对方站点承受过多请求
const MAX_DISCOVERY_PER_RUN = 5;
// 候选池大小：从这批到期链接里随机挑上一条的数量，避免慢站点长期占据队首
const MAX_DISCOVERY_POOL = 40;

export const LINK_CHECK_TASK_ID = 'system:link-verify';
export const LINK_DISCOVER_TASK_ID = 'system:link-backlink-discover';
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
  if (!site.linkVerifyEnabled) {
    taskDetail('「友链检测」已关闭，本轮跳过');
    return empty;
  }

  const intervalHours = site.linkVerifyIntervalHours > 0 ? site.linkVerifyIntervalHours : 24;
  const limit = limitOverride ?? (site.linkVerifyMaxPerRun > 0 ? site.linkVerifyMaxPerRun : 50);
  const cutoff = new Date(Date.now() - intervalHours * 3600 * 1000);
  // 站点的反链比对地址是 localhost / 内网时，反链比对永远匹配不到，只做可达性检测
  const ourSiteUrl = resolveBacklinkSiteUrl(site);
  const siteUrlIsLocal = isLocalUrl(ourSiteUrl);
  const backlinkEnabled = site.linkVerifyCheckBacklink && !siteUrlIsLocal;

  const due = await db.link.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ checkedAt: null }, { checkedAt: { lt: cutoff } }],
    },
    orderBy: [{ checkedAt: 'asc' }],
    take: limit,
    select: { id: true, url: true, backlinkScanUrl: true, backlinkState: true },
  });
  if (due.length === 0) {
    taskDetail('本轮没有到期需要检测的友链');
    if (!isInTaskLogContext()) void appendTaskLog(LINK_CHECK_TASK_ID, '[手动] 没有到期需要检测的友链');
    return empty;
  }

  const result: LinkCheckBatchResult = { ...empty };
  // 手动 / 脚本直接调用时没有任务上下文，明细先攒着，最后随摘要一次写入任务日志
  const manualLines: string[] = [];
  const logDetail = (line: string) => {
    if (isInTaskLogContext()) taskDetail(line);
    else manualLines.push(line);
  };

  for (const link of due) {
    if (isLocalUrl(link.url)) {
      logDetail(`跳过 ${link.url}（本地地址，不做检测）`);
      continue;
    }
    const check = await checkLink(link.url, {
      // 关闭「检测站点可达性」时完全不抓该站点，只做反链部分
      checkReachable: site.linkVerifyCheckReachable,
      // 关闭反链检测时不扫对方页面，保留已有反链状态
      backlinkScanUrl: backlinkEnabled ? link.backlinkScanUrl : null,
      siteUrl: ourSiteUrl,
    });

    await db.link.update({
      where: { id: link.id },
      data: {
        ...(check.reachableChecked
          ? {
              checkState: check.checkState ?? 'INACCESSIBLE',
              checkStatusCode: check.statusCode,
              checkFinalUrl: check.finalUrl,
              checkError: check.error,
            }
          : {}),
        checkedAt: new Date(),
        ...(backlinkEnabled
          ? {
              backlinkState: check.backlinkState,
              backlinkMatchedUrl: check.backlinkMatchedUrl,
              backlinkCheckedAt: link.backlinkScanUrl ? new Date() : null,
            }
          : {}),
      },
    });
    result.checked += 1;
    if (check.checkState === 'ACCESSIBLE') result.accessible += 1;
    else if (check.checkState === 'INACCESSIBLE') result.inaccessible += 1;

    logDetail(`检测 ${link.url}`);
    logDetail(
      `  可达性：${
        check.reachableChecked
          ? `${check.checkState === 'ACCESSIBLE' ? '可访问' : '不可访问'}${
              check.statusCode ? ` HTTP ${check.statusCode}` : ''
            }`
          : '未检测（后台已关闭「检测站点可达性」）'
      }${check.finalUrl && check.finalUrl !== link.url ? `，跳转到 ${check.finalUrl}` : ''}${
        check.error ? `，错误：${check.error}` : ''
      }${check.reachDurationMs !== null ? `，耗时 ${check.reachDurationMs} ms` : ''}`
    );
    const backlinkLog = !site.linkVerifyCheckBacklink
      ? '未检测（后台已关闭「检测反链」）'
      : siteUrlIsLocal
        ? `未检测（反链比对地址 ${ourSiteUrl} 是本地地址，反链比对没有意义）`
        : check.backlinkScanUrl
          ? `扫描 ${check.backlinkScanUrl}${
              check.backlinkStatusCode ? ` → HTTP ${check.backlinkStatusCode}` : ''
            }，页面共 ${check.backlinkLinkCount} 个链接，结果 ${check.backlinkState}${
              check.backlinkMatchedUrl
                ? `（命中 ${check.backlinkMatchedUrl}）`
                : `（未出现本站 ${ourSiteUrl}）`
            }${check.backlinkError ? `，错误：${check.backlinkError}` : ''}`
          : '该友链未配置反链扫描页，结果 NOT_CONFIGURED';
    logDetail(`  反链：${backlinkLog}`);
  }

  // 手动 / 脚本直接调用（不在定时任务执行里）时也留完整记录，避免后台看到的检测结果查无出处
  if (!isInTaskLogContext()) {
    void appendTaskLog(
      LINK_CHECK_TASK_ID,
      `[手动] 全量检测 ${result.checked} 条：可访问 ${result.accessible} 不可访问 ${result.inaccessible}${
        manualLines.length ? `\n${manualLines.map((line) => `  ${line}`).join('\n')}` : ''
      }`
    );
  }
  return result;
}

export interface LinkDiscoverBatchResult {
  found: number;
  scanned: number;
}

/**
 * 自动寻找友链页（独立任务）：
 * 已发布友链里没填反链检测页、或原页面检测失败 / 找不到本站链接的，去对方站点寻找；
 * 找到就写入反链检测页并记为已检测到。按「检测间隔」限制同一条的重复尝试。
 */
export async function runBacklinkDiscoverBatch(): Promise<LinkDiscoverBatchResult> {
  const site = await getSiteSetting();
  const empty = { found: 0, scanned: 0 };
  if (!site.linkVerifyDiscoverBacklink) {
    taskDetail('「自动寻找友链页」已关闭，本轮跳过');
    return empty;
  }

  const intervalHours = site.linkVerifyIntervalHours > 0 ? site.linkVerifyIntervalHours : 24;
  const ourSiteUrl = resolveBacklinkSiteUrl(site);
  if (isLocalUrl(ourSiteUrl)) {
    taskDetail(`反链比对地址 ${ourSiteUrl} 是本地地址，反链比对没有意义，跳过自动寻找友链页`);
    return empty;
  }
  const cutoff = new Date(Date.now() - intervalHours * 3600 * 1000);
  const pool = await db.link.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ backlinkScanUrl: null }, { backlinkState: { in: ['FAILED', 'MISSING'] } }],
      AND: [
        {
          OR: [
            { backlinkCheckedAt: null },
            { backlinkCheckedAt: { lt: cutoff } },
          ],
        },
      ],
    },
    orderBy: [{ backlinkCheckedAt: 'asc' }],
    // 多取一些再打乱：反应慢的站点会一直排在最前面，固定顺序会让它每轮吃满预算，
    // 后面的链接永远轮不到
    take: MAX_DISCOVERY_POOL,
    select: { id: true, url: true, backlinkScanUrl: true },
  });
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const targets = pool.slice(0, MAX_DISCOVERY_PER_RUN);

  const result: LinkDiscoverBatchResult = { ...empty };
  if (targets.length === 0) {
    taskDetail('本轮没有需要寻找友链页的链接');
    return result;
  }
  // 任务整体时间预算：调度器单任务 60 秒超时，这里留出余量；超预算就留到下一轮
  const deadline = Date.now() + 40_000;
  for (const link of targets) {
    if (Date.now() > deadline) break;
    result.scanned += 1;
    // 单条再设 20 秒上限，避免一个站点占用整轮预算
    const linkDeadline = Math.min(deadline, Date.now() + 20_000);
    const found = await discoverBacklinkPage(link.url, ourSiteUrl, {
      deadline: linkDeadline,
      maxCandidates: 8,
      timeoutMs: 4000,
      paths: parseDiscoverPaths(site.linkDiscoverPaths),
    });
    // 单条预算用尽说明还没扫完（不是「确定没有友链页」），本轮不写状态，下一轮接着找
    if (!found && Date.now() >= linkDeadline - 500) {
      taskDetail(`寻找 ${link.url} → 本轮时间预算用尽，下一轮继续`);
      break;
    }
    taskDetail(
      found
        ? `寻找 ${link.url} → 找到友链页 ${found.scanUrl}（命中 ${found.matchedUrl}）`
        : `寻找 ${link.url} → 未找到友链页`
    );
    if (found) {
      result.found += 1;
      await db.link.update({
        where: { id: link.id },
        data: {
          backlinkScanUrl: found.scanUrl,
          backlinkState: 'FOUND',
          backlinkMatchedUrl: found.matchedUrl,
          backlinkCheckedAt: new Date(),
        },
      });
    } else {
      // 没找到也记一次时间，避免每轮重复抓同一站点；
      // 已配置反链页的保留原检测结果（MISSING / FAILED），否则徽章会在「反链待检」和真实结果之间来回跳
      await db.link.update({
        where: { id: link.id },
        data: {
          ...(link.backlinkScanUrl
            ? {}
            : { backlinkState: 'NOT_CONFIGURED' as const, backlinkMatchedUrl: null }),
          backlinkCheckedAt: new Date(),
        },
      });
    }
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
    id: LINK_DISCOVER_TASK_ID,
    name: '友链页寻找',
    description: '没填或失效时自动在对方站点寻找友链页，写入反链检测页',
    intervalSeconds: 30 * 60,
    source: 'system',
    // 启动后先跑一轮：任务状态与「最近错误」不必等满一个间隔才刷新
    runOnStart: true,
    handler: () => runBacklinkDiscoverBatch(),
  });
  registerTask({
    id: LINK_RSS_TASK_ID,
    name: '友链订阅抓取',
    description: '按「友链设置」里的开关与间隔抓取友链 RSS 条目',
    intervalSeconds: 30 * 60,
    source: 'system',
    handler: () => runFeedFetchBatch(),
  });
  console.log('[Scheduler] 友链检测 / 友链页寻找 / 订阅抓取任务已注册（每 30 分钟检查）');
}
