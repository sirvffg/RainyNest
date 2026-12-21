// lib/plugin/upload-api.ts — 插件服务端统一上传 ctx.upload
// 与 /api/upload 共用同一套校验、嗅探、存储提供者与落库回滚，避免插件自己写文件。
// 进度：第二参数可选 { onProgress }，按校验 / 扫描 / 落库阶段回调，用于插件展示进度。
import type { PluginUploadApi, PluginUploadInput, PluginUploadResult } from '@/lib/plugin/types';

/** 上传进度：stage 为处理阶段，percent 为 0-100 */
export interface PluginUploadProgress {
  stage: string;
  percent: number;
}

/** ctx.upload 的可选参数（向后兼容：不传时行为不变） */
export interface PluginUploadOptions {
  onProgress?: (progress: PluginUploadProgress) => void;
}

function normalizeInput(input: PluginUploadInput): { filename: string; mimeType: string; raw: Buffer } {
  if (!input || typeof input !== 'object') {
    throw new Error('ctx.upload 需要 { filename, mimeType, buffer }');
  }
  const filename =
    typeof input.filename === 'string' && input.filename.trim() ? input.filename.trim() : 'upload.bin';
  const mimeType = typeof input.mimeType === 'string' ? input.mimeType : '';
  if (!(input.buffer instanceof Uint8Array) || input.buffer.length === 0) {
    throw new Error('ctx.upload 的 buffer 不能为空');
  }
  return { filename, mimeType, raw: Buffer.from(input.buffer) };
}

export function createPluginUploadApi(): PluginUploadApi {
  return {
    async upload(input: PluginUploadInput, options?: PluginUploadOptions): Promise<PluginUploadResult> {
      const { filename, mimeType, raw } = normalizeInput(input);
      // 动态导入：accept → service 会反向依赖 plugin engine，静态导入会形成模块循环
      const { acceptUpload } = await import('@/lib/upload/accept');
      const result = await acceptUpload({
        buffer: raw,
        filename,
        declaredMime: mimeType,
        scene: 'attachment',
        uploaderId: null,
        onStage: options?.onProgress
          ? (stage, percent) => options.onProgress?.({ stage, percent })
          : undefined,
      });
      if (!result.ok) throw new Error(result.error);

      // 附件库页面缓存失效；定时任务等非请求上下文忽略
      try {
        const { revalidatePath } = await import('next/cache');
        revalidatePath('/console/attachments');
      } catch { /* ignore */ }

      return { url: result.url, storage: result.storage, attachmentId: result.attachmentId };
    },
  };
}
