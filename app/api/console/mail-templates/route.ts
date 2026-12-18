// app/api/console/mail-templates/route.ts — 邮件模板 / 统一外壳读取与保存（仅管理员）
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import {
  ensureNotifyTemplatesReady,
  getMailLayout,
  getMailTemplateDef,
  listMailTemplates,
  resetMailLayout,
  resetMailTemplate,
  saveMailLayout,
  saveMailTemplate,
} from '@/lib/notify/templates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('settings:read');
  if (check) return check;

  const site = await getSiteSetting();
  const base = (site.url || '').replace(/\/$/, '');
  return NextResponse.json({
    templates: await listMailTemplates(),
    // 统一邮件外壳（模板正文外面那层）
    layout: await getMailLayout(),
    // 预览示例数据：站点名与地址取真实设置，避免预览里出现假域名
    sample: {
      siteName: site.title || 'RainyNest',
      siteUrl: base,
      url: base ? `${base}/posts/hello` : '',
      reviewUrl: base ? `${base}/console/links?tab=applications` : '',
      linksUrl: base ? `${base}/links` : '',
    },
  });
}

const saveSchema = z.object({
  // layout=true 时编辑的是统一外壳，不需要 scene
  layout: z.boolean().optional(),
  scene: z.string().min(1).max(60).optional(),
  subject: z.string().max(200).optional(),
  html: z.string().max(30000).optional(),
  reset: z.boolean().optional(),
});

export async function PUT(req: Request) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  const body = await req.json().catch(() => null);
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  const { layout, scene, subject, html, reset } = parsed.data;

  // 统一邮件外壳
  if (layout) {
    if (reset) {
      await resetMailLayout();
      return NextResponse.json({ ok: true, reset: true });
    }
    await saveMailLayout(html ?? '');
    return NextResponse.json({ ok: true });
  }

  if (!scene) return NextResponse.json({ error: '缺少模板场景' }, { status: 400 });

  // 内置场景与插件登记的场景都可编辑
  await ensureNotifyTemplatesReady();
  const def = getMailTemplateDef(scene);
  if (!def) return NextResponse.json({ error: '未知的模板场景' }, { status: 404 });

  if (reset) {
    await resetMailTemplate(scene);
    return NextResponse.json({ ok: true, reset: true });
  }

  await saveMailTemplate(scene, subject?.trim() || def.subject, html?.trim() || def.html);
  return NextResponse.json({ ok: true });
}
