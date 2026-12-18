// app/api/console/mail-templates/route.ts — 邮件模板读取与保存（仅管理员）
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import {
  ensureNotifyTemplatesReady,
  getMailTemplateDef,
  listMailTemplates,
  resetMailTemplate,
  saveMailTemplate,
} from '@/lib/notify/templates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const check = await requirePermission('settings:read');
  if (check) return check;
  return NextResponse.json({ templates: await listMailTemplates() });
}

const saveSchema = z.object({
  scene: z.string().min(1).max(60),
  subject: z.string().max(200).optional(),
  html: z.string().max(20000).optional(),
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

  const { scene, subject, html, reset } = parsed.data;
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
