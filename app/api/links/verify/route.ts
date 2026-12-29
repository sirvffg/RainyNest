// app/api/links/verify/route.ts — 手动触发友链检测（可指定 ids 或检测全部）
import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { checkLink, resolveBacklinkSiteUrl } from '@/lib/link/verify';
import { discoverBacklinkPage } from '@/lib/link/backlink';
import { parseDiscoverPaths } from '@/lib/link/discover-paths';
import { isLocalUrl } from '@/lib/link/url';

const verifySchema = z.object({
  ids: z.array(z.string().min(1)).max(500).optional(),
  all: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('link:verify');
  if (check) return check;

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  const { ids, all } = parsed.data;
  if (!ids?.length && !all) {
    return NextResponse.json({ error: '请选择要检测的链接' }, { status: 400 });
  }

  // 不再限制单次条数：检测全部 / 检测本组都要覆盖完整列表；本地地址的友链不检测
  const targets = (
    await db.link.findMany({
      where: all ? { status: 'PUBLISHED' } : { id: { in: ids } },
      orderBy: [{ checkedAt: 'asc' }],
      select: { id: true, url: true, backlinkScanUrl: true, backlinkState: true },
    })
  ).filter((link) => !isLocalUrl(link.url));

  const site = await getSiteSetting();
  // 反链比对地址是 localhost / 内网时，对方页面不可能链接它，只做可达性检测
  const ourSiteUrl = resolveBacklinkSiteUrl(site);
  const siteUrlIsLocal = isLocalUrl(ourSiteUrl);
  const backlinkEnabled = site.linkVerifyCheckBacklink && !siteUrlIsLocal;
  let accessible = 0;
  let inaccessible = 0;
  // 自动寻找友链页只在指定链接时做（单条请求量可控），全量检测交给定时任务
  let discovered = 0;

  for (const link of targets) {
    const result = await checkLink(link.url, {
      // 后台关闭「检测站点可达性」时手动检测同样跳过可达性
      checkReachable: site.linkVerifyCheckReachable,
      backlinkScanUrl: backlinkEnabled ? link.backlinkScanUrl : null,
      siteUrl: ourSiteUrl,
    });

    let scanUrl = link.backlinkScanUrl;
    let backlinkState = result.backlinkState;
    let backlinkMatchedUrl = result.backlinkMatchedUrl;

    // 没填友链页或原页面失效时，自动在对方站点寻找友链页
    if (
      !all &&
      discovered < 5 &&
      backlinkEnabled &&
      site.linkVerifyDiscoverBacklink &&
      (!scanUrl || backlinkState === 'FAILED' || backlinkState === 'MISSING')
    ) {
      discovered += 1;
      const found = await discoverBacklinkPage(link.url, ourSiteUrl, {
        deadline: Date.now() + 20_000,
        maxCandidates: 8,
        timeoutMs: 5000,
        paths: parseDiscoverPaths(site.linkDiscoverPaths),
      });
      if (found) {
        scanUrl = found.scanUrl;
        backlinkState = 'FOUND';
        backlinkMatchedUrl = found.matchedUrl;
      } else if (!scanUrl) {
        backlinkState = 'NOT_CONFIGURED';
        backlinkMatchedUrl = null;
      }
    }

    await db.link.update({
      where: { id: link.id },
      data: {
        ...(result.reachableChecked
          ? {
              checkState: result.checkState ?? 'INACCESSIBLE',
              checkStatusCode: result.statusCode,
              checkFinalUrl: result.finalUrl,
              checkError: result.error,
            }
          : {}),
        checkedAt: new Date(),
        ...(backlinkEnabled
          ? {
              backlinkScanUrl: scanUrl || null,
              backlinkState,
              backlinkMatchedUrl,
              backlinkCheckedAt: scanUrl ? new Date() : null,
            }
          : {}),
      },
    });
    if (result.checkState === 'ACCESSIBLE') accessible += 1;
    else if (result.checkState === 'INACCESSIBLE') inaccessible += 1;
  }

  // 回传本次被检测链接的最新状态，前端就地更新卡片，不再整页重新拉取
  const links = targets.length
    ? await db.link.findMany({
        where: { id: { in: targets.map((link) => link.id) } },
        select: {
          id: true,
          checkState: true,
          checkStatusCode: true,
          checkError: true,
          checkedAt: true,
          backlinkScanUrl: true,
          backlinkState: true,
        },
      })
    : [];

  return NextResponse.json({
    ok: true,
    checked: targets.length,
    accessible,
    inaccessible,
    /** 本站地址是本地地址，反链部分被跳过 */
    backlinkSkipped: site.linkVerifyCheckBacklink && siteUrlIsLocal,
    links,
  });
}
