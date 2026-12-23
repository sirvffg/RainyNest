// app/api/upload/from-url/route.ts — 按 URL 下载远程文件到附件库（需要 photo:upload）
// 附件页「URL 下载」专用：先 SSRF 校验并限体积下载，再走 acceptUpload 的统一校验与落库。
// 目标存储库跟随后台「后台上传默认存储库」，不在这个入口单独选择。
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { acceptUpload } from '@/lib/upload/accept';
import { getMaxUploadSizeMb } from '@/lib/upload/policy';
import { fetchRemoteFile } from '@/lib/upload/remote';
import { resolveRequestedPolicy } from '@/lib/upload/storage-policy';
import { UnsafeUrlError } from '@/lib/link/safe-fetch';

export const runtime = 'nodejs';
/** 远端下载可能较慢，给足超时时间 */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const url = typeof (body as { url?: unknown })?.url === 'string' ? String((body as { url: string }).url).trim() : '';
  if (!url) return NextResponse.json({ error: '缺少 url 字段' }, { status: 400 });
  const requestedPolicy =
    typeof (body as { policyId?: unknown })?.policyId === 'string'
      ? String((body as { policyId: string }).policyId).trim() || null
      : null;

  // 先确定目标存储库：选错库直接 400，不必白下载一遍
  const policy = await resolveRequestedPolicy(requestedPolicy, 'console');
  if (policy.error) return NextResponse.json({ error: policy.error }, { status: 400 });

  const maxBytes = (await getMaxUploadSizeMb()) * 1024 * 1024;
  let remote;
  try {
    remote = await fetchRemoteFile(url, maxBytes);
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '下载失败 请检查地址' },
      { status: 400 }
    );
  }

  const session = await auth();
  const result = await acceptUpload({
    buffer: remote.buffer,
    filename: remote.filename,
    declaredMime: remote.mimeType,
    scene: 'attachment',
    uploaderId: session?.user?.id ?? null,
    policyId: policy.policyId,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  revalidatePath('/console/attachments');
  return NextResponse.json(
    {
      url: result.url,
      storage: result.storage,
      width: result.width,
      height: result.height,
    },
    { status: 201 }
  );
}
