// app/api/console/attachments/variant-meta/route.ts — 图片尺寸变体的体积信息
// 后台详情里要显示「每个尺寸多大」，体积只能由服务端真实生成后统计，
// 这里按需生成（与 ?w= 走同一份缓存），返回宽高与字节数。
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { resolveLocalUploadPath } from '@/lib/upload/service';
import { readImageSize } from '@/lib/upload/image-size';
import { renderVariant } from '@/lib/upload/variants';
import { isAllowedVariantWidth, isBitmapUrl, VARIANT_WIDTHS } from '@/lib/upload/variant-url';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  const url = (req.nextUrl.searchParams.get('url') || '').trim().split('?')[0];
  if (!url.startsWith('/uploads/') || !isBitmapUrl(url)) {
    return NextResponse.json({ error: '仅支持本地图片地址' }, { status: 400 });
  }
  const file = resolveLocalUploadPath(url);
  if (!file) return NextResponse.json({ error: '附件路径不合法' }, { status: 400 });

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
    const variant = await renderVariant(file, width);
    if (!variant) continue;
    const size = readImageSize(variant.buffer);
    items.push({ width, height: size?.height ?? null, bytes: variant.buffer.length });
  }

  return NextResponse.json({ ok: true, items });
}
