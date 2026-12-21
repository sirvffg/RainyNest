// app/api/console/backup/restore/route.ts — 从 .db / 备份 zip 恢复（仅管理员）
// 备份恢复属于专用导入流程（不走统一上传接口），也不设固定大小上限：
// 请求体流式落临时文件后解析，避免整包驻留内存；磁盘空间不足会直接报错。
import { NextResponse, NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireSession } from '@/lib/api-auth';
import { BACKUP_DIR, restoreFromFile, restoreFromUpload } from '@/lib/backup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 只允许这两类备份文件 */
function safeFileName(raw: string): string {
  const base = (raw || '').split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/[^\w.\-]/g, '_');
  return cleaned || 'backup.zip';
}

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }
  const perms = session.user.permissions || [];
  if (!perms.includes('*')) {
    return NextResponse.json({ error: '只有管理员可以恢复备份' }, { status: 403 });
  }

  await mkdir(BACKUP_DIR, { recursive: true });
  const tempPath = path.join(BACKUP_DIR, `.restore-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  try {
    let filename = '';
    let result;

    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      // 兼容旧表单上传：读到内存后转交（不带大小上限）
      const form = await req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return NextResponse.json({ error: '缺少 file 字段' }, { status: 400 });
      }
      filename = safeFileName(file.name);
      result = await restoreFromUpload(Buffer.from(await file.arrayBuffer()), filename);
    } else {
      // 新流程：请求体就是文件本身，直接流式落盘（前端用 XHR 发原始文件）
      if (!req.body) return NextResponse.json({ error: '缺少请求体' }, { status: 400 });
      filename = safeFileName(req.headers.get('x-filename') || 'backup.zip');
      await pipeline(Readable.fromWeb(req.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(tempPath));
      result = await restoreFromFile(tempPath, filename);
    }

    // 恢复后刷新前台缓存
    try {
      revalidatePath('/', 'layout');
    } catch { /* 非请求上下文忽略 */ }

    return NextResponse.json({
      ok: true,
      ...result,
      restartRequired: true,
      message: '数据库已恢复，建议重启服务以确保所有连接使用新库',
    });
  } catch (err) {
    console.error('[api/console/backup/restore] failed:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '恢复失败' },
      { status: 400 }
    );
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}
