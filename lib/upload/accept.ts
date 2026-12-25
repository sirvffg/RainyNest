// lib/upload/accept.ts — 上传内容校验 + 落库（HTTP 入口与分片上传共用）
// 顺序固定：大小 → 扩展名 → 病毒扫描 → 内容级校验（图片 magic / 文档结构 / SVG 清洗）
// → 图片规整与宽高读取 → storeUpload（配额、去重、策略、落库、审计）。
import 'server-only';
import { normalizeImage } from '@/lib/image';
import { sniffImage } from '@/lib/upload/image-type';
import { scanUploadBuffer } from '@/lib/upload/antivirus';
import {
  UNSNIFFED_UPLOAD_EXTS,
  IMAGE_FILE_EXTS,
  getCustomUploadExts,
  getMaxUploadSizeMb,
  resolveUploadExt,
} from '@/lib/upload/policy';
import { validateFileContent } from '@/lib/upload/file-type';
import { sanitizeSvg } from '@/lib/upload/svg';
import { readImageSize } from '@/lib/upload/image-size';
import { storeUpload } from '@/lib/upload/service';
import type { AttachmentVisibility, UploadScene } from '@/lib/upload/service';

export interface AcceptUploadInput {
  buffer: Buffer;
  filename: string;
  /** 浏览器声明的 MIME，仅作参考，真实类型以内容嗅探为准 */
  declaredMime: string;
  scene: UploadScene;
  /** 场景子目录：相册上传传相册名称（仅本地根目录库生效） */
  sceneFolder?: string;
  uploaderId?: string | null;
  visibility?: AttachmentVisibility;
  /** 评论图片上限（MB），仅 scene=comment 时使用 */
  commentMaxMb?: number;
  /** 指定首选存储策略（StoragePolicy.id） */
  policyId?: string | null;
  /** 阶段进度回调：插件 ctx.upload 用它上报 0-100 的进度 */
  onStage?: (stage: string, percent: number) => void;
}

export type AcceptUploadResult =
  | {
      ok: true;
      url: string;
      storage: string;
      attachmentId: string;
      width: number | null;
      height: number | null;
    }
  | { ok: false; status: number; error: string };

/** 统一校验并落库；返回 ok=false 时交给调用方直接回错误响应 */
export async function acceptUpload(input: AcceptUploadInput): Promise<AcceptUploadResult> {
  const { scene } = input;
  const report = input.onStage ?? (() => {});
  const compactImageScene = scene === 'login' || scene === 'logo';
  const maxMb =
    scene === 'comment'
      ? (input.commentMaxMb ?? 10)
      : compactImageScene
        ? 10
        : await getMaxUploadSizeMb();
  if (input.buffer.length > maxMb * 1024 * 1024) {
    return {
      ok: false,
      status: 400,
      error:
        scene === 'comment'
          ? `图片不能超过 ${maxMb}MB`
          : compactImageScene
            ? '图片文件过大 请压缩到 10MB 以内'
            : `文件超过 ${maxMb}MB 上限`,
    };
  }
  report('size', 10);

  let ext = resolveUploadExt(input.filename, input.declaredMime);
  let isCustomExt = false;
  if (!ext) {
    // 后台允许的自定义后缀：只按后缀放行，后续跳过文件内容检测
    ext = resolveUploadExt(input.filename, input.declaredMime, await getCustomUploadExts());
    isCustomExt = Boolean(ext);
  }
  if (!ext) {
    return {
      ok: false,
      status: 400,
      error: '不支持的文件类型，仅限图片 / 音频 / 视频 / 文档 / 压缩包、Adobe 与各类工程文件或后台允许的自定义后缀',
    };
  }

  // 可选病毒扫描：配置 ClamAV 后启用，未配置时直接放行
  const scan = await scanUploadBuffer(input.buffer);
  if (!scan.clean) {
    return {
      ok: false,
      status: 400,
      error: scan.reason ? `文件未通过病毒扫描：${scan.reason}` : '文件未通过病毒扫描',
    };
  }

  report('scan', 40);
  let buffer = input.buffer;
  let mimeType = input.declaredMime;
  // 工程/创意文件与自定义后缀跳过图片嗅探：浏览器可能把它们声明成 image/*，不能按图片校验
  let isImageUpload =
    !isCustomExt &&
    !UNSNIFFED_UPLOAD_EXTS.has(ext) &&
    (input.declaredMime.startsWith('image/') || IMAGE_FILE_EXTS.has(ext));

  // 评论场景服务端强制「仅图片」：先按声明类型 / 扩展名挡掉文档、压缩包、音视频，
  // 再靠下面的内容嗅探确认不是伪装成图片的其它文件
  if (scene === 'comment' && !isImageUpload) {
    return { ok: false, status: 400, error: '评论图片仅支持 JPEG / PNG / GIF / WebP / AVIF' };
  }
  if (compactImageScene && !isImageUpload) {
    return {
      ok: false,
      status: 400,
      error: '仅支持图片格式（JPEG / PNG / GIF / WebP / AVIF / SVG）',
    };
  }

  if (isImageUpload) {
    const sniffed = sniffImage(buffer);
    if (!sniffed) {
      return {
        ok: false,
        status: 400,
        error: '图片内容不合法 仅支持 JPEG / PNG / GIF / WebP / AVIF / SVG',
      };
    }
    // 评论图片一律拒绝 SVG（可执行脚本风险更高，评论区不需要矢量图）
    if (scene === 'comment' && sniffed.svg) {
      return {
        ok: false,
        status: 400,
        error: '评论图片仅支持 JPEG / PNG / GIF / WebP / AVIF',
      };
    }
    ext = sniffed.ext;
    mimeType = sniffed.mime;

    if (sniffed.svg) {
      // SVG 先清洗再落盘：去掉脚本 / 事件属性 / 外部引用，洗不干净直接拒绝
      const result = sanitizeSvg(buffer.toString('utf8'));
      if (!result.ok || !result.svg) {
        return { ok: false, status: 400, error: result.reason || 'SVG 内容不合法' };
      }
      buffer = Buffer.from(result.svg, 'utf8');
    }
  } else {
    // 压缩包 / 文档 / 音视频按真实字节校验，改后缀伪装的文件直接拒绝
    const contentError = validateFileContent(buffer, ext);
    if (contentError) return { ok: false, status: 400, error: contentError };
    isImageUpload = false;
  }

  // 图片按 EXIF 方向校正（sharp 不可用时原样返回）并读取宽高；SVG 保持原样
  let width: number | null = null;
  let height: number | null = null;
  if (isImageUpload && ext !== 'svg') {
    // 登录图标 / 用户头像：不限制原始像素 自动缩小到最大 512×512 并压缩到 1MB 以内
    const normalized = await normalizeImage(
      buffer,
      compactImageScene ? { maxDimension: 512, maxBytes: 1024 * 1024 } : undefined
    );
    buffer = normalized.buffer;
    width = normalized.width ?? null;
    height = normalized.height ?? null;
    if (!width || !height) {
      // 没装 sharp 时按文件头解析，保证附件库仍有宽高
      const size = readImageSize(buffer);
      width = size?.width ?? width;
      height = size?.height ?? height;
    }
    if (compactImageScene && buffer.length > 1024 * 1024) {
      return {
        ok: false,
        status: 400,
        error: '图片压缩后仍超过 1MB 请更换图片（动图等无法自动缩小的格式请先手动压缩）',
      };
    }
  }

  report('store', 80);

  try {
    const stored = await storeUpload({
      buffer,
      filename: input.filename || `upload.${ext}`,
      mimeType,
      ext,
      scene,
      sceneFolder: input.sceneFolder,
      uploaderId: input.uploaderId ?? null,
      width,
      height,
      visibility: input.visibility,
      policyId: input.policyId ?? null,
    });
    report('done', 100);
    return {
      ok: true,
      url: stored.url,
      storage: stored.storage,
      attachmentId: stored.attachmentId,
      width: stored.width ?? width,
      height: stored.height ?? height,
    };
  } catch (err) {
    // 用错误码判断配额超限：跨模块引用类本身在打包后可能取不到，不依赖 instanceof
    if ((err as { code?: string } | null)?.code === 'UPLOAD_QUOTA') {
      return { ok: false, status: 413, error: err instanceof Error ? err.message : '存储配额已满' };
    }
    // 存储策略单文件上限：属于用户可修正的输入问题，按 400 返回而不是 500
    if ((err as { code?: string } | null)?.code === 'UPLOAD_SIZE_LIMIT') {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : '文件超过存储策略上限',
      };
    }
    // 目标存储后端写入失败：不自动换后端，按 502 返回具体原因
    if ((err as { code?: string } | null)?.code === 'UPLOAD_PROVIDER') {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : '目标存储库写入失败',
      };
    }
    // 存储策略限制的文件类型：400，提示可调整策略
    if ((err as { code?: string } | null)?.code === 'UPLOAD_TYPE_NOT_ALLOWED') {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : '当前存储策略不允许该文件类型',
      };
    }
    console.error('[upload] store failed:', err);
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : '上传失败 请稍后重试',
    };
  }
}
