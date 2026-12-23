// lib/upload/policy.ts — 上传类型与大小策略（HTTP 入口与插件 ctx.upload 共用）
// 唯一来源：改这里，/api/upload 与插件服务端上传同时生效。
import { getSiteSetting } from '@/lib/site';

/** 通用附件单文件上限默认值（MB）：数据库没配或读取失败时兜底 */
export const DEFAULT_MAX_UPLOAD_SIZE_MB = 50;

/**
 * 通用附件单文件上限（MB）：读取后台「设置 → 附件」的 uploadMaxSizeMb。
 * 评论图片不受影响，仍按评论设置里的 uploadMaxSize 校验。
 */
export async function getMaxUploadSizeMb(): Promise<number> {
  try {
    const site = await getSiteSetting();
    const mb = Number(site.uploadMaxSizeMb);
    if (Number.isFinite(mb) && mb >= 1) return Math.min(512, Math.trunc(mb));
  } catch {
    // 数据库不可用（构建、首次启动）时用默认值
  }
  return DEFAULT_MAX_UPLOAD_SIZE_MB;
}

/** 通用附件单文件上限（字节），HTTP 入口与插件上传共用的校验值 */
export async function getMaxUploadSizeBytes(): Promise<number> {
  return (await getMaxUploadSizeMb()) * 1024 * 1024;
}

/**
 * 全站附件存储配额（MB）：0 表示不限制。
 * 统计口径为附件记录大小之和（含回收站，因为文件仍在磁盘）。
 */
export async function getStorageQuotaMb(): Promise<number> {
  try {
    const site = await getSiteSetting();
    const mb = Number(site.storageQuotaMb);
    if (Number.isFinite(mb) && mb > 0) return Math.trunc(mb);
  } catch {
    // 数据库不可用时按不限制处理
  }
  return 0;
}

/** 允许的 MIME → 落盘扩展名 */
export const ALLOWED_TYPES: Record<string, string> = {
  // 图片
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  // 音频
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  // 视频
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  // 文档
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  // 压缩包
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-7z-compressed': '7z',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
};

/** 浏览器有时不给 MIME（如 docx / md），按扩展名兜底 */
const EXT_FALLBACK = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg',
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac',
  'mp4', 'webm', 'ogv', 'mov',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md',
  'zip', '7z', 'rar',
]);

/** 允许的扩展名清单（不含点）：前端选文件时先用它拦掉不支持的类型 */
export const ALLOWED_UPLOAD_EXTS = [...EXT_FALLBACK];

/** 这些后缀仍需按真实字节做图片嗅探 */
export const IMAGE_FILE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);

/** 按 MIME / 扩展名解析落盘扩展名，不在白名单内返回 null */
export function resolveUploadExt(filename: string, mimeType: string): string | null {
  const mapped = ALLOWED_TYPES[mimeType];
  if (mapped) return mapped;
  if (!mimeType || mimeType === 'application/octet-stream') {
    const ext = (filename.split('.').pop() || '').toLowerCase();
    if (EXT_FALLBACK.has(ext)) return ext;
  }
  return null;
}
