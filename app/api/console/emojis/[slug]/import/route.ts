// app/api/console/emojis/[slug]/import/route.ts — 批量导入整套表情（zip 或 多文件）
// 写操作：服务端校验 emoji:manage 权限；内置库内容只读
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission, slugify } from '@/lib/api-auth';
import { db } from '@/lib/prisma';
import { invalidateEmojiCache } from '@/lib/comment/emoji-store';
import { LOTTIE_EMOJI_MAP } from '@/lib/comment/lottie-emojis';
import { deleteEmojiAssets, isValidEmojiName, isValidLibrarySlug, saveEmojiAssets } from '@/lib/comment/emoji-storage';
import { parseEmojiArchive, parseEmojiFiles, type ImportEntry, type ImportSkipped } from '@/lib/comment/emoji-import';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** 单个压缩包上限 */
const MAX_ARCHIVE_BYTES = 60 * 1024 * 1024;
/** 单次最多导入的表情数量 */
const MAX_ITEMS = 300;

// 同一个库同时只允许一个导入任务：双击 / 重复选择压缩包时第二次直接拒绝，
// 否则两个请求会互相删除对方刚写入的文件
const importLocks = new Set<string>();

function baseName(source: string): string {
  return (source.replace(/\\/g, '/').split('/').pop() || source).replace(/\.[^.]+$/, '');
}

/** 由文件名推导短代码；显式指定但冲突时报错，推导出来的自动加后缀 */
function resolveName(entry: ImportEntry, used: Set<string>): { name: string } | { reason: string } {
  const base = baseName(entry.sourceName);
  const explicit = entry.nameHint?.trim().toLowerCase();
  const derived = explicit || base.toLowerCase().replace(/[^a-z0-9_+-]+/g, '-').replace(/^-+|-+$/g, '') || slugify(base);
  const candidate = derived || `emoji-${Date.now().toString(36)}`;
  if (!isValidEmojiName(candidate)) {
    return { reason: '短代码不合法（只允许小写字母 数字 _ + -）' };
  }
  if (!used.has(candidate)) {
    used.add(candidate);
    return { name: candidate };
  }
  if (explicit) return { reason: `短代码 ${candidate} 已被占用` };
  for (let i = 2; i <= 99; i += 1) {
    const next = `${candidate}-${i}`;
    if (next.length <= 40 && !used.has(next)) {
      used.add(next);
      return { name: next };
    }
  }
  return { reason: '短代码重复过多 无法自动命名' };
}

function resolveLabel(entry: ImportEntry): string {
  const label = entry.labelHint?.trim() || baseName(entry.sourceName);
  return label.slice(0, 30) || '未命名表情';
}

async function importIntoLibrary(slug: string, req: NextRequest): Promise<Response> {
  const library = await db.emojiLibrary.findUnique({ where: { slug }, select: { id: true, source: true } });
  if (!library) return NextResponse.json({ error: '表情库不存在' }, { status: 404 });
  if (library.source === 'builtin') {
    return NextResponse.json({ error: '内置表情库内容只读 请新建自建库后导入' }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: '请求必须是 multipart/form-data' }, { status: 400 });
  }

  const manifest = typeof form.get('manifest') === 'string' ? String(form.get('manifest')) : undefined;
  const archive = form.get('archive');
  let parsed: { entries: ImportEntry[]; skipped: ImportSkipped[] };

  if (archive instanceof File && archive.size > 0) {
    if (archive.size > MAX_ARCHIVE_BYTES) {
      return NextResponse.json({ error: '压缩包不能超过 60MB' }, { status: 400 });
    }
    if (!/\.zip$/i.test(archive.name)) {
      return NextResponse.json({ error: '压缩包只支持 .zip 格式' }, { status: 400 });
    }
    parsed = parseEmojiArchive(Buffer.from(await archive.arrayBuffer()));
  } else {
    const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) {
      return NextResponse.json({ error: '请选择 zip 压缩包或至少一个 .json 动画文件' }, { status: 400 });
    }
    parsed = await parseEmojiFiles(files, manifest);
  }

  const skipped: ImportSkipped[] = [...parsed.skipped];
  let entries = parsed.entries;
  if (entries.length > MAX_ITEMS) {
    for (const extra of entries.slice(MAX_ITEMS)) {
      skipped.push({ name: extra.sourceName, reason: `单次最多导入 ${MAX_ITEMS} 个` });
    }
    entries = entries.slice(0, MAX_ITEMS);
  }
  if (entries.length === 0) {
    return NextResponse.json({ imported: 0, skipped }, { status: 200 });
  }

  // 短代码全局唯一：内置表情 + 现有条目 + 本次导入
  const used = new Set<string>(Object.keys(LOTTIE_EMOJI_MAP));
  const existing = await db.emojiItem.findMany({ select: { name: true } });
  for (const row of existing) used.add(row.name);

  const last = await db.emojiItem.findFirst({
    where: { libraryId: library.id },
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  let sortOrder = (last?.sortOrder ?? -1) + 1;

  const rows: {
    libraryId: string;
    name: string;
    label: string;
    char: string;
    file: string;
    thumb: string | null;
    sortOrder: number;
  }[] = [];
  const savedNames: string[] = [];

  for (const entry of entries) {
    const resolved = resolveName(entry, used);
    if ('reason' in resolved) {
      skipped.push({ name: entry.sourceName, reason: resolved.reason });
      continue;
    }
    try {
      const assets = await saveEmojiAssets(slug, resolved.name, entry.lottie, entry.thumb);
      savedNames.push(resolved.name);
      rows.push({
        libraryId: library.id,
        name: resolved.name,
        label: resolveLabel(entry),
        char: (entry.charHint ?? '').trim().slice(0, 8),
        file: assets.file,
        thumb: assets.thumb ?? null,
        sortOrder: sortOrder++,
      });
    } catch {
      skipped.push({ name: entry.sourceName, reason: '文件写入失败' });
    }
  }

  if (rows.length === 0) {
    return NextResponse.json({ imported: 0, skipped }, { status: 200 });
  }

  try {
    await db.emojiItem.createMany({ data: rows });
  } catch {
    // 写库失败时把刚落盘的文件清掉，避免留下孤儿文件
    for (const name of savedNames) await deleteEmojiAssets(slug, name);
    return NextResponse.json({ error: '导入写入数据库失败 请重试' }, { status: 500 });
  }

  invalidateEmojiCache();
  return NextResponse.json({ imported: rows.length, skipped }, { status: 201 });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const deny = await requirePermission('emoji:manage');
  if (deny) return deny;

  const { slug } = await ctx.params;
  if (!isValidLibrarySlug(slug)) return NextResponse.json({ error: '非法的库标识' }, { status: 400 });

  if (importLocks.has(slug)) {
    return NextResponse.json({ error: '该表情库正在导入中 请稍候' }, { status: 409 });
  }
  importLocks.add(slug);
  try {
    return await importIntoLibrary(slug, req);
  } finally {
    importLocks.delete(slug);
  }
}
