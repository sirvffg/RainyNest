// app/api/links/feeds/route.ts — 友链 RSS 条目
// 匿名开放条件：站点设置里显式开启「公开订阅动态」(linkRssPublic) 时才允许匿名读取，
// 且只返回已发布友链的条目；管理员（link:view）始终可读，并获得未读/收藏/稍后读/隐藏统计。
import { NextResponse, NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { hasPermission } from '@/lib/api-auth';

type FeedFilter = 'all' | 'unread' | 'favorite' | 'readLater' | 'hidden';

export async function GET(req: NextRequest) {
  const session = await auth();
  const canManage = Boolean(session && hasPermission(session, 'link:view'));
  const site = await getSiteSetting();
  if (!canManage && !site.linkRssPublic) {
    return NextResponse.json({ error: '未开放订阅动态' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const linkId = searchParams.get('linkId');
  const rawFilter = searchParams.get('filter') as FeedFilter | null;
  const filter: FeedFilter = canManage && rawFilter ? rawFilter : 'all';
  const take = Math.min(200, Math.max(1, Number(searchParams.get('limit')) || 100));

  // 订阅范围：选中的订阅源 + 匿名时只取已发布友链
  const scope = {
    ...(linkId ? { linkId } : {}),
    link: canManage ? {} : { status: 'PUBLISHED' },
  };
  // 订阅源列表始终展示全部订阅源，不随当前选中项收缩
  const sourceScope = { link: canManage ? {} : { status: 'PUBLISHED' } };
  // 隐藏条目独立成列表，不进主时间线
  const visible = { ...scope, hidden: filter === 'hidden' };

  const listWhere = {
    ...visible,
    ...(filter === 'unread' ? { read: false } : {}),
    ...(filter === 'favorite' ? { favorite: true } : {}),
    ...(filter === 'readLater' ? { readLater: true } : {}),
  };

  const items = await db.linkFeedItem.findMany({
    where: listWhere,
    orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    take,
    include: { link: { select: { id: true, name: true, url: true, logo: true, status: true } } },
  });

  if (!canManage) return NextResponse.json({ list: items });

  const [total, unread, favorite, readLater, hidden, bySource] = await Promise.all([
    db.linkFeedItem.count({ where: visible }),
    db.linkFeedItem.count({ where: { ...visible, read: false } }),
    db.linkFeedItem.count({ where: { ...visible, favorite: true } }),
    db.linkFeedItem.count({ where: { ...visible, readLater: true } }),
    db.linkFeedItem.count({ where: { ...scope, hidden: true } }),
    db.linkFeedItem.groupBy({
      by: ['linkId', 'read', 'hidden'],
      where: sourceScope,
      _count: { _all: true },
    }),
  ]);

  const links = await db.link.findMany({ select: { id: true, name: true, logo: true } });
  const sourceMap = new Map(links.map((link) => [link.id, { ...link, total: 0, unread: 0 }]));
  for (const row of bySource) {
    const entry = sourceMap.get(row.linkId);
    if (!entry || row.hidden) continue;
    entry.total += row._count._all;
    if (!row.read) entry.unread += row._count._all;
  }
  const sources = [...sourceMap.values()].filter((source) => source.total > 0);

  return NextResponse.json({ list: items, total, unread, favorite, readLater, hidden, sources });
}
