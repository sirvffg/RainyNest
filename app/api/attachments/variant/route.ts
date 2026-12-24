// app/api/attachments/variant/route.ts — 站内图片变体代理
// 公开可匿名访问：给没有原生图片处理能力的存储（S3 兼容 / 雨云等）在页面与后台详情里出尺寸变体。
// 只接受附件库中真实存在的绝对地址，避免被当成任意 URL 代理；宽度只认白名单档位。
import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/lib/prisma';
import { renderRemoteVariant } from '@/lib/upload/variants';
import { isAllowedVariantWidth } from '@/lib/upload/variant-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const url = (req.nextUrl.searchParams.get('url') || '').trim();
  const width = Number(req.nextUrl.searchParams.get('w'));
  if (!/^https?:\/\//i.test(url) || !isAllowedVariantWidth(width)) {
    return NextResponse.json({ error: '参数不合法' }, { status: 400 });
  }

  const exists = await db.attachment.findFirst({ where: { url }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: '附件不存在' }, { status: 404 });

  const variant = await renderRemoteVariant(url, width);
  // 生成失败（sharp 不可用 / 原图拉取失败）时直接回退原图
  if (!variant) return NextResponse.redirect(url, 302);

  return new Response(new Uint8Array(variant.buffer), {
    headers: {
      'Content-Type': variant.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
