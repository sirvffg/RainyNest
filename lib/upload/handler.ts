// lib/upload/handler.ts — 统一上传 HTTP 入口（Server-only）
// 全站只有一个上传实现：/api/upload（通用附件）与 ?scene=comment（评论图片）
// 旧路径 /api/comments/upload 保留为评论场景别名，内部同样调用这里。
// 大文件由 /api/upload/chunk 分片上传，最终同样落到 accept.ts → service.ts。
import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { requirePermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import { checkUnverifiedRestriction } from '@/lib/account-restriction';
import { resolveClientIp } from '@/lib/comment/ip';
import { isRateLimited } from '@/lib/comment/rate-limit';
import { getCommentConfig, canUploadCommentImage } from '@/lib/comment/config';
import { acceptUpload } from '@/lib/upload/accept';
import { resolveRequestedPolicy } from '@/lib/upload/storage-policy';
import { normalizeUploadScene } from '@/lib/upload/service';
import type { AttachmentVisibility, UploadScene } from '@/lib/upload/service';

async function readForm(req: NextRequest): Promise<FormData | Response> {
  try {
    return await req.formData();
  } catch {
    return NextResponse.json({ error: '请求必须是 multipart/form-data' }, { status: 400 });
  }
}

/** 表单里的可见性字段：仅认 private，其余按公开处理 */
function readVisibility(form: FormData): AttachmentVisibility {
  const raw = String(form.get('visibility') ?? '').toLowerCase();
  return raw === 'private' ? 'private' : 'public';
}

/**
 * 统一上传处理：
 * - scene=attachment：通用附件，登录 + photo:upload，单文件上限读后台「设置 → 附件」，多类型白名单
 * - scene=comment：评论图片，按评论设置的匿名开关 / IP 限流 / 大小限制，仅图片且拒绝 SVG
 */
export async function handleUpload(req: NextRequest, scene: UploadScene): Promise<Response> {
  // ── 评论图片：保持原有匿名、限流与尺寸策略 ──
  if (scene === 'comment') {
    const site = await getSiteSetting();
    const ip = resolveClientIp(req.headers, site) || 'unknown';
    if (isRateLimited(`comment-upload:${ip}`, 20, 10 * 60_000)) {
      return NextResponse.json({ error: '上传过于频繁 请稍后重试' }, { status: 429 });
    }

    const session = await auth();
    const config = await getCommentConfig();
    if (!canUploadCommentImage(config, session?.user)) {
      if (!session?.user?.id) {
        return NextResponse.json({ error: '登录后才能上传图片' }, { status: 401 });
      }
      return NextResponse.json({ error: '当前未开启评论图片上传' }, { status: 403 });
    }
    // 未完成验证账号限制（此接口不走中间件，单独校验）
    if (session?.user?.id) {
      const restriction = await checkUnverifiedRestriction(session.user.id, site, false);
      if (restriction) return NextResponse.json({ error: restriction }, { status: 403 });
    }

    const form = await readForm(req);
    if (form instanceof Response) return form;
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: '缺少 file 字段' }, { status: 400 });
    }

    // 目标存储库：设置里评论场景指定的库，未配置时按优先级（0 最高）自动选
    const policy = await resolveRequestedPolicy(null, 'comment');

    const result = await acceptUpload({
      buffer: Buffer.from(await file.arrayBuffer()),
      filename: file.name || 'image',
      declaredMime: file.type,
      scene: 'comment',
      uploaderId: session?.user?.id ?? null,
      commentMaxMb: config.uploadMaxSize,
      policyId: policy.policyId,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ url: result.url }, { status: 201 });
  }

  // ── 通用附件 ──
  const check = await requirePermission('photo:upload');
  if (check) return check;

  const form = await readForm(req);
  if (form instanceof Response) return form;
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: '缺少 file 字段' }, { status: 400 });
  }

  const session = await auth();
  // 未完成验证账号限制（此接口不走中间件，单独校验）
  if (session?.user?.id) {
    const site = await getSiteSetting();
    const restriction = await checkUnverifiedRestriction(session.user.id, site, false);
    if (restriction) return NextResponse.json({ error: restriction }, { status: 403 });
  }
  // 表单里的场景可能是插件页面场景（plugin:admin:<slug>:<path>）或内置场景，优先使用表单声明
  const resolvedScene = normalizeUploadScene(String(form.get('scene') ?? ''), scene);
  // 目标存储库：上传弹窗显式选择优先，其次是该场景配置的存储库，都没有按优先级自动选
  const policy = await resolveRequestedPolicy(String(form.get('policyId') ?? '') || null, resolvedScene);
  if (policy.error) return NextResponse.json({ error: policy.error }, { status: 400 });

  const result = await acceptUpload({
    buffer: Buffer.from(await file.arrayBuffer()),
    filename: file.name || 'upload',
    declaredMime: file.type,
    scene: resolvedScene,
    sceneFolder: String(form.get('folder') ?? '').slice(0, 80),
    uploaderId: session?.user?.id ?? null,
    // 私有附件需要签名地址访问，仅后台显式选择时才使用
    visibility: readVisibility(form),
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
