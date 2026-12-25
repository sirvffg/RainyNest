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

/** Adobe 全家桶常见工程 / 素材后缀：按后缀放行，不做内容检测，下载时强制按附件处理 */
export const ADOBE_UPLOAD_EXTS = new Set([
  // Photoshop
  'psd', 'psb', 'abr', 'atn', 'pat', 'csh', 'aco', 'ase',
  // Illustrator
  'ai', 'eps', 'ait',
  // InDesign
  'indd', 'idml', 'indt', 'indb',
  // Premiere Pro / After Effects / Audition
  'prproj', 'aep', 'aepx', 'sesx', 'mogrt',
  // XD / Animate / Captivate
  'xd', 'fla', 'flv', 'cptx',
  // Lightroom / Camera Raw / Bridge
  'lrcat', 'lrcat-data', 'lrprev', 'lrtemplate', 'dng', 'xmp',
]);

/** 各类工程 / 设计 / 三维 / 影视项目文件：按后缀放行，不做格式解析，下载时强制按附件处理 */
export const ENGINEERING_UPLOAD_EXTS = new Set([
  // CAD / BIM / 三维建模
  'dwg', 'dxf', 'dwt', 'dgn', 'rvt', 'rfa', 'ifc', 'skp',
  'step', 'stp', 'iges', 'igs', 'stl', 'obj', '3mf', 'amf', 'ply', 'dae',
  'blend', 'fbx', '3ds', 'max', 'ma', 'mb', 'c4d', 'gltf', 'glb', 'usdz', 'abc', 'hdr', 'exr',
  // UI / 原型 / 思维导图 / 办公工程
  'fig', 'sketch', 'afdesign', 'afphoto', 'afpub', 'vsd', 'vsdx', 'xmind', 'drawio', 'zxp',
  // 影视 / 音频工程
  'drp', 'veg', 'flp', 'als', 'cpr', 'ptx', 'mxf', 'braw', 'r3d', 'cube',
  // 游戏 / 开发工程
  'unitypackage', 'uproject', 'uasset', 'umap', 'tscn', 'godot',
  'sln', 'csproj', 'vbproj', 'fsproj', 'vcxproj', 'vcproj', 'pbxproj', 'ipynb', 'rproj',
  // 电子 / EDA 工程
  'kicad_pcb', 'kicad_sch', 'kicad_pro', 'kicad_mod', 'prjpcb', 'pcb', 'sch', 'brd', 'dsn', 'gbr',
  // 磁盘镜像
  'iso', 'img',
]);

/** 跳过图片内容嗅探的工程/创意文件后缀（Adobe 全家桶 + 各类工程文件） */
export const UNSNIFFED_UPLOAD_EXTS = new Set([...ADOBE_UPLOAD_EXTS, ...ENGINEERING_UPLOAD_EXTS]);

/** 浏览器有时不给 MIME（如 docx / md），按扩展名兜底；含 Adobe 全家桶与各类工程文件后缀 */
const EXT_FALLBACK = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg',
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac',
  'mp4', 'webm', 'ogv', 'mov',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md',
  'zip', '7z', 'rar',
  ...ADOBE_UPLOAD_EXTS,
  ...ENGINEERING_UPLOAD_EXTS,
]);

/** 允许的扩展名清单（不含点）：前端选文件时先用它拦掉不支持的类型 */
export const ALLOWED_UPLOAD_EXTS = [...EXT_FALLBACK];

/** 自定义扩展名：禁止网页/脚本这类可能被直接渲染执行的后缀 */
const CUSTOM_EXT_BLOCKLIST = new Set([
  'html',
  'htm',
  'xhtml',
  'xml',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'php',
  'phtml',
  'jsp',
  'asp',
  'aspx',
  'sh',
  'bat',
  'cmd',
  'exe',
  'msi',
  'dll',
  // 快捷方式 / 系统脚本 / 可执行包也不允许自定义
  'lnk',
  'url',
  'reg',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'wsf',
  'wsh',
  'hta',
  'scr',
  'com',
  'pif',
  'cpl',
  'jar',
  'class',
  'apk',
  'deb',
  'rpm',
  'appimage',
  'run',
  'so',
  'dylib',
  'bin',
]);

/** 自定义扩展名最多允许多少个 */
export const CUSTOM_UPLOAD_EXT_MAX_COUNT = 30;

/** 自定义扩展名格式：字母数字开头，可含 + _ -，1-16 位 */
const CUSTOM_EXT_PATTERN = /^[a-z0-9][a-z0-9+_-]{0,15}$/;

/** 解析数据库里保存的自定义扩展名（容错读取：非法、内置、黑名单项直接忽略） */
export function parseCustomUploadExts(raw: string | null | undefined): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? '').split(/[,，;；\s]+/)) {
    const ext = part.trim().toLowerCase().replace(/^\.+/, '');
    if (!ext) continue;
    if (!CUSTOM_EXT_PATTERN.test(ext)) continue;
    if (EXT_FALLBACK.has(ext) || CUSTOM_EXT_BLOCKLIST.has(ext)) continue;
    if (!out.includes(ext)) out.push(ext);
  }
  return out.slice(0, CUSTOM_UPLOAD_EXT_MAX_COUNT);
}

/** 校验后台提交的自定义扩展名，返回规范化后的逗号串（空则 null） */
export function normalizeCustomUploadExtsInput(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw != null && typeof raw !== 'string') {
    return { ok: false, error: '自定义扩展名格式不合法' };
  }
  const exts: string[] = [];
  for (const part of String(raw ?? '').split(/[,，;；\s]+/)) {
    const display = part.trim();
    if (!display) continue;
    const ext = display.toLowerCase().replace(/^\.+/, '');
    if (!CUSTOM_EXT_PATTERN.test(ext)) {
      return {
        ok: false,
        error: `扩展名「${display}」格式不合法 只能包含字母 数字 加号 短横线 下划线 长度 1-16`,
      };
    }
    if (EXT_FALLBACK.has(ext)) continue;
    if (CUSTOM_EXT_BLOCKLIST.has(ext)) {
      return { ok: false, error: `扩展名「${ext}」可能存在安全风险 不允许自定义` };
    }
    if (!exts.includes(ext)) exts.push(ext);
  }
  if (exts.length > CUSTOM_UPLOAD_EXT_MAX_COUNT) {
    return { ok: false, error: `自定义扩展名最多 ${CUSTOM_UPLOAD_EXT_MAX_COUNT} 个` };
  }
  return { ok: true, value: exts.length > 0 ? exts.join(',') : null };
}

/** 读取后台配置的自定义上传扩展名（只校验后缀，不做内容检测） */
export async function getCustomUploadExts(): Promise<string[]> {
  try {
    const site = await getSiteSetting();
    return parseCustomUploadExts(site.uploadExtraExts);
  } catch {
    return [];
  }
}

/** 当前全部允许的上传扩展名：内置白名单 + 后台自定义 */
export async function getAllowedUploadExts(): Promise<string[]> {
  return [...ALLOWED_UPLOAD_EXTS, ...(await getCustomUploadExts())];
}

/** 这些后缀仍需按真实字节做图片嗅探 */
export const IMAGE_FILE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);

/** 按 MIME / 扩展名解析落盘扩展名，不在白名单（含自定义扩展名）内返回 null */
export function resolveUploadExt(
  filename: string,
  mimeType: string,
  customExts: string[] = []
): string | null {
  const mapped = ALLOWED_TYPES[mimeType];
  if (mapped) return mapped;
  const ext = (filename.split('.').pop() || '').toLowerCase();
  // 内置兜底后缀（含 Adobe 工程格式）不依赖浏览器 MIME，按文件名后缀放行
  if (EXT_FALLBACK.has(ext)) return ext;
  // 自定义扩展名不信任浏览器 MIME，按文件名后缀放行（后续也不做内容检测）
  if (customExts.includes(ext)) return ext;
  return null;
}
