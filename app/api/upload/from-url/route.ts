// app/api/upload/from-url/route.ts — 按 URL 下载远程文件到附件库（需要 photo:upload）
// 所有上传弹窗的「URL 下载」页签共用：先 SSRF 校验并限体积下载，再走 acceptUpload 的统一校验与落库。
// 目标存储库与场景目录跟弹窗里选择的一致（相册图片仍落 gallery/<相册名>）。
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { checkUnverifiedRestriction } from '@/lib/account-restriction';
import { acceptUpload } from '@/lib/upload/accept';
import { getMaxUploadSizeMb } from '@/lib/upload/policy';
import { fetchRemoteFile } from '@/lib/upload/remote';
import { resolveRequestedPolicy } from '@/lib/upload/storage-policy';
import type { UploadScene } from '@/lib/upload/service';
import { UnsafeUrlError } from '@/lib/link/safe-fetch';

export const runtime = 'nodejs';
/** 远端下载可能较慢，给足超时时间 */
export const maxDuration = 60;

/** 与统一上传入口一致的场景白名单 */
const SCENES: UploadScene[] = ['attachment', 'gallery', 'friend_link', 'moment', 'post'];

export async function POST(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  // 未完成验证账号限制（上传接口不走中间件，单独校验）
  const session = await auth();
  if (session?.user?.id) {
    const restriction = await checkUnverifiedRestriction(
      session.user.id,
      await getSiteSetting(),
      false
    );
    if (restriction) return NextResponse.json({ error: restriction }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const payload = body as Record<string, unknown> | null;
  const url = typeof payload?.url === 'string' ? String(payload.url).trim() : '';
  if (!url) return NextResponse.json({ error: '缺少 url 字段' }, { status: 400 });
  const requestedPolicy =
    typeof payload?.policyId === 'string' ? String(payload.policyId).trim() || null : null;
  // 场景与场景目录：与弹窗里的本地/分片上传保持一致
  const sceneRaw = typeof payload?.scene === 'string' ? payload.scene : '';
  const scene: UploadScene = SCENES.includes(sceneRaw as UploadScene)
    ? (sceneRaw as UploadScene)
    : 'attachment';
  const sceneFolder = typeof payload?.folder === 'string' ? payload.folder.slice(0, 80) : '';

  // 先确定目标存储库：选错库直接 400，不必白下载一遍
  const policy = await resolveRequestedPolicy(requestedPolicy, scene);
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

  const result = await acceptUpload({
    buffer: remote.buffer,
    filename: remote.filename,
    declaredMime: remote.mimeType,
    scene,
    sceneFolder,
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
