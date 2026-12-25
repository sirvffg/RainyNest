// app/api/upload/chunk/route.ts — 大文件分片上传（统一入口的补充通道）
// 前端在文件超过阈值时自动切片；这里只负责收片，最后一片到齐后拼接收口，
// 之后仍走 lib/upload/accept.ts → lib/upload/service.ts（校验 / 配额 / 策略 / 落库 / 审计）。
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { checkUnverifiedRestriction } from '@/lib/account-restriction';
import { acceptUpload } from '@/lib/upload/accept';
import { resolveRequestedPolicy } from '@/lib/upload/storage-policy';
import { normalizeUploadScene } from '@/lib/upload/service';
import {
  assembleChunks,
  discardChunkSession,
  isComplete,
  isValidUploadId,
  readChunkSession,
  saveChunk,
} from '@/lib/upload/chunk';

export const runtime = 'nodejs';

/** 单次请求体上限：分片大小 + 表单额外开销，防止有人拿分片接口当大文件直传绕过分片 */
const MAX_CHUNK_BYTES = 32 * 1024 * 1024;
/** 分片总数上限：按 8MB 一片可支持约 4GB */
const MAX_TOTAL_CHUNKS = 512;

export async function POST(req: NextRequest) {
  // 分片上传只面向后台附件场景，评论图片体积小走普通接口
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

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: '请求必须是 multipart/form-data' }, { status: 400 });
  }

  const uploadId = String(form.get('uploadId') ?? '');
  if (!uploadId) return NextResponse.json({ error: '缺少 uploadId' }, { status: 400 });
  // 格式非法属于客户端输入问题：提前按 400 返回，不要等到 saveChunk 抛错变 500
  if (!isValidUploadId(uploadId)) {
    return NextResponse.json({ error: 'uploadId 不合法' }, { status: 400 });
  }

  // 主动取消：丢掉已上传的分片
  if (String(form.get('abort') ?? '') === '1') {
    await discardChunkSession(uploadId);
    return NextResponse.json({ ok: true, aborted: true });
  }

  const index = Number(form.get('index'));
  const total = Number(form.get('total'));
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || total > MAX_TOTAL_CHUNKS) {
    return NextResponse.json({ error: '分片参数不合法' }, { status: 400 });
  }
  if (index < 0 || index >= total) {
    return NextResponse.json({ error: '分片序号超出范围' }, { status: 400 });
  }

  const chunk = form.get('chunk');
  if (!(chunk instanceof File)) {
    return NextResponse.json({ error: '缺少 chunk 字段' }, { status: 400 });
  }
  if (chunk.size > MAX_CHUNK_BYTES) {
    return NextResponse.json({ error: '单个分片过大' }, { status: 400 });
  }

  const filename = String(form.get('filename') ?? '') || undefined;
  const mimeType = String(form.get('mimeType') ?? '') || undefined;
  const size = Number(form.get('size') ?? 0) || 0;
  const visibility = String(form.get('visibility') ?? '') === 'private' ? 'private' : 'public';
  const policyId = String(form.get('policyId') ?? '') || null;
  // 场景与场景目录：与单请求上传保持一致，相册图片才能落到 gallery/<相册名称>
  const sceneRaw = String(form.get('scene') ?? '');
  const scene = normalizeUploadScene(sceneRaw, 'attachment');
  const sceneFolder = String(form.get('folder') ?? '').slice(0, 80);

  try {
    const meta = await saveChunk({
      uploadId,
      index,
      total,
      buffer: Buffer.from(await chunk.arrayBuffer()),
      filename,
      mimeType,
      size,
      scene: 'attachment',
      visibility,
    });

    if (!isComplete(meta)) {
      return NextResponse.json({
        ok: true,
        uploadId,
        received: meta.received.length,
        total: meta.total,
        done: false,
      });
    }

    // 全部分片到齐：拼接后走统一校验与落库
    const buffer = await assembleChunks(meta);
    // 目标存储库：上传弹窗显式选择优先，其次是该场景配置的存储库，都没有按优先级自动选
    const policy = await resolveRequestedPolicy(policyId, scene);
    if (policy.error) {
      await discardChunkSession(uploadId);
      return NextResponse.json({ error: policy.error }, { status: 400 });
    }
    const result = await acceptUpload({
      buffer,
      filename: meta.filename,
      declaredMime: meta.mimeType,
      scene,
      sceneFolder,
      uploaderId: session?.user?.id ?? null,
      visibility: meta.visibility,
      policyId: policy.policyId,
    });
    await discardChunkSession(uploadId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    revalidatePath('/console/attachments');
    return NextResponse.json(
      {
        ok: true,
        done: true,
        url: result.url,
        storage: result.storage,
        width: result.width,
        height: result.height,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[api/upload/chunk] failed:', err);
    // 会话状态异常时清掉，避免用户反复卡在同一份坏数据上
    const session = await readChunkSession(uploadId);
    if (!session) await discardChunkSession(uploadId);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '分片上传失败' },
      { status: 500 }
    );
  }
}
