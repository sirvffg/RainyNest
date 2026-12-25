// lib/upload/providers/local.ts — 本地磁盘存储驱动
// 本地也是可配置后端：每条策略可以指定独立子目录与是否按年月分目录，因此可以建多条本地策略。
// 上传路径统一是 <数据根>/uploads/<子目录>/<comments>/<年月>/<随机名>.<ext>，对外地址 /uploads/...
import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { uploadsDir } from '@/lib/paths';
import type {
  AttachmentStorageResult,
  AttachmentUploadInput,
  StorageConfig,
  StorageProviderInstance,
} from './types';

export interface LocalProviderOptions {
  /** 相对 uploads 根目录的子目录，可为空表示直接放根下 */
  subdir?: string;
  /** 是否按年月建子目录，默认开启 */
  monthFolder?: boolean;
  /** 完整策略配置：命名方式与文件类型限制也在这里 */
  config?: StorageConfig;
}

/** 子目录清洗：逐段剔除非法字符，禁止 .. 与空段，最多 4 层 */
export function normalizeLocalSubdir(raw?: string): string {
  return (raw || '')
    .split(/[\\/]+/)
    .map((segment) => segment.trim().replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter(Boolean)
    .slice(0, 4)
    .join('/');
}

/** 上传场景：决定本地根目录库下的固定归档目录 */
export type LocalUploadScene =
  | 'attachment'
  | 'comment'
  | 'gallery'
  | 'friend_link'
  | 'moment'
  | 'post'
  | 'login'
  | 'logo';

/** 相册目录名清洗：保留中文，空格转连字符，去掉路径与非法字符，限制 40 字符 */
export function normalizeAlbumFolder(raw?: string): string {
  const name = (raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 40);
  return name || 'album';
}

/** 初始化时预建的固定归档目录（相册子目录与年月目录仍在上传时按需创建） */
const SCENE_UPLOAD_DIRS = ['other', 'gallery', 'friend_link', 'shuoshuo', 'posts', 'comments', 'login', 'logo'] as const;

/** 启动时预建上传目录结构：空站点也能直接看到分类目录 */
export async function ensureUploadSceneDirs(): Promise<void> {
  const root = uploadsDir();
  await mkdir(root, { recursive: true });
  await Promise.all(
    SCENE_UPLOAD_DIRS.map((dir) => mkdir(path.join(root, dir), { recursive: true }))
  );
}

/**
 * 本地上传的目录段：
 * - 策略配置了子目录：子目录 / comments（评论图）/ 年月，完全按存储库配置走；
 * - 系统保留的根目录库（子目录为空）：按场景固定归档
 *   相册 gallery/<相册名称>、友链 friend_link、说说 shuoshuo、文章 posts/<年月>、评论 comments[/年月]，
 *   普通附件 other[/年月]。
 */
export function localSegments(options: {
  subdir?: string;
  monthFolder?: boolean;
  scene?: LocalUploadScene;
  folder?: string;
  now?: Date;
}): string[] {
  const now = options.now ?? new Date();
  const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const subdir = normalizeLocalSubdir(options.subdir);
  if (subdir) {
    const segments = [subdir];
    if (options.scene === 'comment') segments.push('comments');
    if (options.monthFolder !== false) segments.push(month);
    return segments;
  }

  switch (options.scene) {
    case 'gallery':
      return ['gallery', normalizeAlbumFolder(options.folder)];
    case 'friend_link':
      return ['friend_link'];
    case 'moment':
      return ['shuoshuo'];
    case 'post':
      return ['posts', month];
    case 'comment':
      return options.monthFolder !== false ? ['comments', month] : ['comments'];
    case 'login':
      return ['login'];
    case 'logo':
      return ['logo'];
    default:
      // 普通附件统一放 other；开启年月分目录时再按年月细分
      return options.monthFolder !== false ? ['other', month] : ['other'];
  }
}

/** 随机落盘文件名：时间戳 base36 + 随机串，扩展名来自内容嗅探 */
export function randomStoredName(ext: string, now = new Date()): string {
  return `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`;
}

/** /uploads/... 还原成磁盘路径；越界路径一律返回 null */
export function resolveLocalUploadFile(url: string): string | null {
  const prefix = '/uploads/';
  if (!url.startsWith(prefix)) return null;
  const root = uploadsDir();
  const file = path.resolve(root, ...url.slice(prefix.length).split('/'));
  if (!file.startsWith(root + path.sep)) return null;
  return file;
}

/** 允许的文件大类：与 Halo 本地策略的文件类型限制一致 */
export const LOCAL_FILE_CATEGORIES = ['IMAGE', 'SVG', 'VIDEO', 'AUDIO', 'DOCUMENT', 'ARCHIVE'] as const;
export type LocalFileCategory = (typeof LOCAL_FILE_CATEGORIES)[number];

const EXT_CATEGORY: Record<string, LocalFileCategory> = {
  jpg: 'IMAGE',
  jpeg: 'IMAGE',
  png: 'IMAGE',
  gif: 'IMAGE',
  webp: 'IMAGE',
  svg: 'SVG',
  mp3: 'AUDIO',
  wav: 'AUDIO',
  ogg: 'AUDIO',
  m4a: 'AUDIO',
  aac: 'AUDIO',
  flac: 'AUDIO',
  mp4: 'VIDEO',
  webm: 'VIDEO',
  ogv: 'VIDEO',
  mov: 'VIDEO',
  pdf: 'DOCUMENT',
  doc: 'DOCUMENT',
  docx: 'DOCUMENT',
  xls: 'DOCUMENT',
  xlsx: 'DOCUMENT',
  ppt: 'DOCUMENT',
  pptx: 'DOCUMENT',
  txt: 'DOCUMENT',
  md: 'DOCUMENT',
  zip: 'ARCHIVE',
  '7z': 'ARCHIVE',
  rar: 'ARCHIVE',
  // Adobe 全家桶工程 / 素材文件：归入文档类 仅默认「无限制」策略可上传
  psd: 'DOCUMENT',
  psb: 'DOCUMENT',
  abr: 'DOCUMENT',
  atn: 'DOCUMENT',
  pat: 'DOCUMENT',
  csh: 'DOCUMENT',
  aco: 'DOCUMENT',
  ase: 'DOCUMENT',
  ai: 'DOCUMENT',
  eps: 'DOCUMENT',
  ait: 'DOCUMENT',
  indd: 'DOCUMENT',
  idml: 'DOCUMENT',
  indt: 'DOCUMENT',
  indb: 'DOCUMENT',
  prproj: 'DOCUMENT',
  aep: 'DOCUMENT',
  aepx: 'DOCUMENT',
  sesx: 'DOCUMENT',
  mogrt: 'DOCUMENT',
  xd: 'DOCUMENT',
  fla: 'DOCUMENT',
  flv: 'VIDEO',
  cptx: 'DOCUMENT',
  lrcat: 'DOCUMENT',
  'lrcat-data': 'DOCUMENT',
  lrprev: 'DOCUMENT',
  lrtemplate: 'DOCUMENT',
  dng: 'DOCUMENT',
  xmp: 'DOCUMENT',
  // 各类工程 / 设计 / 三维 / 影视项目文件：归入文档类
  dwg: 'DOCUMENT',
  dxf: 'DOCUMENT',
  dwt: 'DOCUMENT',
  dgn: 'DOCUMENT',
  rvt: 'DOCUMENT',
  rfa: 'DOCUMENT',
  ifc: 'DOCUMENT',
  skp: 'DOCUMENT',
  step: 'DOCUMENT',
  stp: 'DOCUMENT',
  iges: 'DOCUMENT',
  igs: 'DOCUMENT',
  stl: 'DOCUMENT',
  obj: 'DOCUMENT',
  '3mf': 'DOCUMENT',
  amf: 'DOCUMENT',
  ply: 'DOCUMENT',
  dae: 'DOCUMENT',
  blend: 'DOCUMENT',
  fbx: 'DOCUMENT',
  '3ds': 'DOCUMENT',
  max: 'DOCUMENT',
  ma: 'DOCUMENT',
  mb: 'DOCUMENT',
  c4d: 'DOCUMENT',
  gltf: 'DOCUMENT',
  glb: 'DOCUMENT',
  usdz: 'DOCUMENT',
  abc: 'DOCUMENT',
  hdr: 'DOCUMENT',
  exr: 'DOCUMENT',
  fig: 'DOCUMENT',
  sketch: 'DOCUMENT',
  afdesign: 'DOCUMENT',
  afphoto: 'DOCUMENT',
  afpub: 'DOCUMENT',
  vsd: 'DOCUMENT',
  vsdx: 'DOCUMENT',
  xmind: 'DOCUMENT',
  drawio: 'DOCUMENT',
  zxp: 'ARCHIVE',
  drp: 'DOCUMENT',
  veg: 'DOCUMENT',
  flp: 'DOCUMENT',
  als: 'DOCUMENT',
  cpr: 'DOCUMENT',
  ptx: 'DOCUMENT',
  mxf: 'VIDEO',
  braw: 'VIDEO',
  r3d: 'VIDEO',
  cube: 'DOCUMENT',
  unitypackage: 'ARCHIVE',
  uproject: 'DOCUMENT',
  uasset: 'DOCUMENT',
  umap: 'DOCUMENT',
  tscn: 'DOCUMENT',
  godot: 'DOCUMENT',
  sln: 'DOCUMENT',
  csproj: 'DOCUMENT',
  vbproj: 'DOCUMENT',
  fsproj: 'DOCUMENT',
  vcxproj: 'DOCUMENT',
  vcproj: 'DOCUMENT',
  pbxproj: 'DOCUMENT',
  ipynb: 'DOCUMENT',
  rproj: 'DOCUMENT',
  kicad_pcb: 'DOCUMENT',
  kicad_sch: 'DOCUMENT',
  kicad_pro: 'DOCUMENT',
  kicad_mod: 'DOCUMENT',
  prjpcb: 'DOCUMENT',
  pcb: 'DOCUMENT',
  sch: 'DOCUMENT',
  brd: 'DOCUMENT',
  dsn: 'DOCUMENT',
  gbr: 'DOCUMENT',
  // 磁盘镜像
  iso: 'ARCHIVE',
  img: 'ARCHIVE',
};

/** 把落盘扩展名归到文件大类，未知扩展名返回 null */
export function categorizeExtension(ext: string): LocalFileCategory | null {
  return EXT_CATEGORY[(ext || '').toLowerCase()] ?? null;
}

/** 解析文件类型限制：空或包含 ALL 表示不限制，返回 null */
export function parseAllowedCategories(raw?: string): Set<LocalFileCategory> | null {
  const list = (raw || '')
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  if (list.length === 0 || list.includes('ALL')) return null;
  const valid = list.filter((item): item is LocalFileCategory =>
    (LOCAL_FILE_CATEGORIES as readonly string[]).includes(item)
  );
  return valid.length > 0 ? new Set(valid) : null;
}

/** 当前策略是否允许该扩展名（未知类型按拒绝处理） */
export function isExtensionAllowed(ext: string, config: StorageConfig): boolean {
  const allowed = parseAllowedCategories(config.allowedFileTypes);
  if (!allowed) return true;
  const category = categorizeExtension(ext);
  return category ? allowed.has(category) : false;
}

/** 重命名方式：与 Halo 一致支持随机 / UUID / 时间戳 / 保留原始文件名 */
export function buildLocalStoredName(
  ext: string,
  config: StorageConfig,
  now = new Date(),
  originalName?: string
): string {
  // 保留连字符与下划线，避免 lrcat-data / kicad_pcb 这类合法后缀被改名
  const safeExt = (ext || 'bin').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'bin';
  const method = (config.renameMethod || 'RANDOM').toUpperCase();
  if (method === 'NONE') {
    const stem = sanitizeOriginalStem(originalName);
    return stem ? `${stem}.${safeExt}` : fallbackRandomName(safeExt, 16);
  }
  if (method === 'UUID') return `${randomUUID()}.${safeExt}`;
  if (method === 'TIMESTAMP') return `${now.getTime()}${randomBytes(2).toString('hex')}.${safeExt}`;
  const raw = Number(config.randomLength);
  const length = Number.isFinite(raw) ? Math.min(64, Math.max(8, Math.trunc(raw))) : 16;
  return fallbackRandomName(safeExt, length);
}

/** 原始文件名清洗：去掉路径与非法字符，保留中文，限制 80 字符 */
function sanitizeOriginalStem(raw?: string): string {
  const base = (raw || '').split(/[\\/]/).pop() || '';
  return base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '')
    .replace(/\.[^.]{1,12}$/, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80);
}

/** 随机名兜底：长度 8-64 */
function fallbackRandomName(safeExt: string, length: number): string {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = randomBytes(length);
  let name = '';
  for (let i = 0; i < length; i += 1) name += alphabet[bytes[i] % alphabet.length];
  return `${name}.${safeExt}`;
}

export function createLocalProvider(name: string, options: LocalProviderOptions): StorageProviderInstance {
  async function upload(input: AttachmentUploadInput): Promise<AttachmentStorageResult> {
    const now = new Date();
    const segments = localSegments({ subdir: options.subdir, monthFolder: options.monthFolder, now });
    const relative = [
      ...segments,
      buildLocalStoredName(extensionOf(input.filename), options.config ?? {}, now, input.filename),
    ].join('/');
    const absolute = path.join(uploadsDir(), ...relative.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, input.buffer);
    return { url: `/uploads/${relative}` };
  }

  async function remove(urlOrId: string): Promise<boolean> {
    const file = resolveLocalUploadFile(urlOrId);
    if (!file) return false;
    try {
      await unlink(file);
      return true;
    } catch (err) {
      // 文件已经不存在视为删除成功
      return (err as NodeJS.ErrnoException)?.code === 'ENOENT';
    }
  }

  return { name, upload, delete: remove };
}

/** 从文件名取扩展名（探测上传用，正常上传由调用方给出 ext） */
function extensionOf(filename: string): string {
  const ext = (filename.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext || 'bin';
}
