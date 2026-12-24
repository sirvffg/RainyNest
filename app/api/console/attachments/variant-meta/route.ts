// app/api/console/attachments/variant-meta/route.ts — 图片尺寸变体的体积信息
// 后台详情里要显示「每个尺寸多大」，体积只能由服务端真实生成后统计：
// - 本地库：与 ?w= 共用同一份缓存，sharp 生成后读体积
// - OSS / COS / OBS：拼上对象存储原生图片处理参数，只取响应头 Content-Length 不落盘
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { resolveLocalUploadPath } from '@/lib/upload/service';
import { readImageSize } from '@/lib/upload/image-size';
import { renderRemoteVariant, renderVariant } from '@/lib/upload/variants';
import {
  canVariant,
  isAllowedVariantWidth,
  isBitmapUrl,
  isNativeVariantStorage,
  variantUrl,
  VARIANT_WIDTHS,
} from '@/lib/upload/variant-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 远程对象存储变体：只读响应头里的体积，拿完体积立即断开 */
async function remoteVariantBytes(target: string): Promise<number | null> {
  try {
    const res = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const length = Number(res.headers.get('content-length') || 0);
    await res.body?.cancel().catch(() => {});
    return length > 0 ? length : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  const url = (req.nextUrl.searchParams.get('url') || '').trim().split('?')[0];
  const isRemote = /^https?:\/\//i.test(url);
  let storage: string | null = null;
  let file: string | null = null;

  if (isRemote) {
    // 远程地址必须对得上附件库记录，避免这里被当成任意地址代理
    const attachment = await db.attachment.findFirst({
      where: { url },
      select: { storage: true },
    });
    if (!attachment) return NextResponse.json({ error: '附件不存在' }, { status: 400 });
    storage = attachment.storage;
  } else {
    if (!url.startsWith('/uploads/') || !isBitmapUrl(url)) {
      return NextResponse.json({ error: '仅支持本地图片地址' }, { status: 400 });
    }
    file = resolveLocalUploadPath(url);
    if (!file) return NextResponse.json({ error: '附件路径不合法' }, { status: 400 });
  }

  if (!canVariant(url, storage)) {
    return NextResponse.json({ error: '该存储不支持生成尺寸变体' }, { status: 400 });
  }

  const requested = (req.nextUrl.searchParams.get('widths') || '')
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  // 只接受白名单宽度，与 ?w= 保持一致
  const widths = (requested.length > 0 ? requested : [...VARIANT_WIDTHS])
    .filter((value) => isAllowedVariantWidth(value))
    .slice(0, VARIANT_WIDTHS.length);
  if (widths.length === 0) {
    return NextResponse.json({ error: '宽度不在允许范围' }, { status: 400 });
  }

  const items: Array<{ width: number; height: number | null; bytes: number }> = [];
  for (const rawWidth of widths) {
    const width = Math.min(2560, Math.max(16, Math.round(rawWidth)));
    if (file) {
      const variant = await renderVariant(file, width);
      if (!variant) continue;
      const size = readImageSize(variant.buffer);
      items.push({ width, height: size?.height ?? null, bytes: variant.buffer.length });
      continue;
    }
    const target = variantUrl(url, width, storage);
    if (!target) continue;
    if (!isNativeVariantStorage(storage)) {
      // 没有原生图片处理的存储：站内缩放后直接统计体积（与代理接口共用缓存）
      const variant = await renderRemoteVariant(url, width);
      if (!variant) continue;
      const size = readImageSize(variant.buffer);
      items.push({ width, height: size?.height ?? null, bytes: variant.buffer.length });
      continue;
    }
    const bytes = await remoteVariantBytes(target);
    if (!bytes) continue;
    items.push({ width, height: null, bytes });
  }

  return NextResponse.json({ ok: true, items });
}
