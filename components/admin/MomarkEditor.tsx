// components/admin/MomarkEditor.tsx — Momark 后台 Markdown 编辑器（Web Component 接入）
// 通过 /momark/momark-editor.js 注册 <momark-editor>，离线加载全部资源
'use client';

import { useEffect, useRef, useState } from 'react';
import UploadDialog from '@/components/shared/UploadDialog';

type MomarkUpload = (file: File, kind: string) => Promise<string> | string;

/** Momark「插入文件」菜单的文件类别 */
type FileKind = 'image' | 'audio' | 'video' | 'pdf' | 'word' | 'file';

interface FileKindConfig {
  accept: string;
  title: string;
}

const FILE_KIND_CONFIG: Record<FileKind, FileKindConfig> = {
  image: { accept: 'image/*', title: '上传图片' },
  audio: { accept: 'audio/*', title: '上传音频' },
  video: { accept: 'video/*', title: '上传视频' },
  pdf: { accept: '.pdf,application/pdf', title: '上传 PDF 文档' },
  word: {
    accept:
      '.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    title: '上传 Word 文档',
  },
  file: { accept: '', title: '上传文件' },
};

function normalizeFileKind(raw?: string): FileKind {
  return raw === 'image' || raw === 'audio' || raw === 'video' || raw === 'pdf' || raw === 'word'
    ? raw
    : 'file';
}

/** Momark「插入文件」面板菜单项文案 → 文件类别（iframe 等非文件项不拦截） */
const FILES_PANEL_LABELS: Record<string, FileKind> = {
  图片: 'image',
  音频: 'audio',
  视频: 'video',
  pdf: 'pdf',
  PDF: 'pdf',
  word: 'word',
  Word: 'word',
  文件: 'file',
};

/** 面板顺序兜底：图片 / 音频 / 视频 / iframe / pdf / word / 文件 */
const FILES_PANEL_INDEX_KINDS: (FileKind | null)[] = [
  'image',
  'audio',
  'video',
  null,
  'pdf',
  'word',
  'file',
];

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'avif', 'bmp']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogv', 'mov']);

function extOf(name: string): string {
  const base = name.split(/[?#]/)[0].split('/').pop() || '';
  const index = base.lastIndexOf('.');
  return index > 0 ? base.slice(index + 1).toLowerCase() : '';
}

function fileNameFromUrl(url: string): string {
  try {
    const base = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || '');
    return base || 'file';
  } catch {
    return 'file';
  }
}

function markdownLabel(name: string): string {
  return name.replace(/[[\]\\]/g, '').trim() || 'file';
}

/** 根据文件真实类型决定插入 Markdown 形式：图片 / 音视频 / 普通下载链接 */
function resolveInsertKind(kind: FileKind, name: string, mimeType?: string | null): FileKind {
  const mime = (mimeType || '').toLowerCase();
  const ext = extOf(name);
  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.includes('word') || ext === 'doc' || ext === 'docx') return 'word';
  if (mime || ext) return 'file';
  return kind;
}

function buildInsertMarkdown(
  kind: FileKind,
  url: string,
  name?: string,
  mimeType?: string | null
): string {
  const displayName = name || fileNameFromUrl(url);
  const finalKind = resolveInsertKind(kind, displayName, mimeType);
  if (finalKind === 'image') {
    const alt = markdownLabel(displayName.replace(/\.[^.]+$/, ''));
    return `\n![${alt}](${url})\n`;
  }
  if (finalKind === 'audio') return `\n<audio controls src="${url}"></audio>\n`;
  if (finalKind === 'video') return `\n<video controls src="${url}"></video>\n`;
  return `\n[${markdownLabel(displayName)}](${url})\n`;
}

interface MomarkElement extends HTMLElement {
  uploadFile?: MomarkUpload;
  insertText: (text: string) => boolean;
  replaceSelection: (text: string) => boolean;
  focus: () => void;
  addTool: (tool: Record<string, unknown>, after?: string) => boolean;
}

interface EditorToolRequest {
  path: string;
  method?: 'GET' | 'POST';
  apply?: 'insert' | 'replace';
}

interface EditorToolItem {
  key: string;
  label: string;
  icon?: string;
  tooltip?: string;
  insert?: string;
  wrap?: [string, string];
  shortcut?: string;
  request?: EditorToolRequest;
}

interface EditorAction extends EditorToolItem {
  pluginSlug: string;
  items?: EditorToolItem[];
  after?: string;
}

interface ToolbarContext {
  insert: (text: string) => boolean;
  replaceSelection: (text: string) => boolean;
  getSelection: () => { from: number; to: number; text: string };
  getText: () => string;
  focus: () => void;
  setState?: (state: { loading?: boolean }) => void;
}

const PLUGIN_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.23 8.77c.24-.24.581-.353.917-.303.515.077.877.528 1.073 1.01a2.5 2.5 0 1 0 3.259-3.259c-.482-.196-.933-.558-1.01-1.073-.05-.336.062-.676.303-.917l1.525-1.525A2.402 2.402 0 0 1 12 1.998c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02Z"/></svg>';

// 宿主内置工具：从附件库插入图片（不是插件工具，id 固定且不与内置重名）
const ATTACHMENT_TOOL_ID = 'rn-attachment-picker';
const ATTACHMENT_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><circle cx="12" cy="13" r="2"/><path d="m14.5 10.5 2 2"/></svg>';

// 单例加载：CSS + 模块脚本只注入一次
let loader: Promise<void> | null = null;

function loadMomarkEditor(): Promise<void> {
  if (loader) return loader;
  loader = (async () => {
    if (!document.querySelector('link[data-momark-editor-css]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/momark/momark-editor.css';
      link.dataset.momarkEditorCss = 'true';
      document.head.appendChild(link);
    }
    // fill 模式下让编辑器铺满容器 放开内部 min-height 约束并裁剪溢出 避免出现边缘滚动条
    let fillStyle = document.getElementById('momark-editor-fill-style') as HTMLStyleElement | null;
    if (!fillStyle) {
      fillStyle = document.createElement('style');
      fillStyle.id = 'momark-editor-fill-style';
      document.head.appendChild(fillStyle);
    }
    fillStyle.textContent = [
      'momark-editor[data-fill="true"] { display: block; height: 100%; min-height: 0; overflow: hidden; }',
      'momark-editor[data-fill="true"] > div,',
      'momark-editor[data-fill="true"] .momark-editor-shell { height: 100% !important; min-height: 0 !important; max-height: 100%; }',
      'momark-editor[data-fill="true"] .momark-editor-shell { border-radius: 0; }',
      'momark-editor[data-fill="true"] .momark-window { border-radius: 0 !important; }',
      'momark-editor[data-fill="true"] .momark-canvas { padding: 0 !important; }',
      // 移动端整宽展示：窗口去圆角与毛玻璃 避免换肤后半透明标题栏在圆角处溢出产生白色缺角
      '@media (max-width: 720px) {',
      '  momark-editor .momark-window,',
      '  momark-editor .momark-window.is-maximized { border-radius: 0 !important; border: 0 !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }',
      '  momark-editor .momark-editor-shell { border-radius: 0; }',
      '  momark-editor .momark-window__bar,',
      '  momark-editor .momark-sidebar { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }',
      '}',
    ].join('\n');
    if (!customElements.get('momark-editor')) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.type = 'module';
        script.src = '/momark/momark-editor.js';
        script.dataset.momarkEditor = 'true';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Momark 编辑器资源加载失败'));
        document.head.appendChild(script);
      });
      await customElements.whenDefined('momark-editor');
    }
  })().catch((err) => {
    loader = null;
    throw err;
  });
  return loader;
}

function normalizeToolId(pluginSlug: string, key: string): string {
  const raw = `plugin-${pluginSlug}-${key}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return raw.startsWith('plugin-') ? raw : `plugin-${raw}`;
}

export default function MomarkEditor({
  value,
  onChange,
  onSave,
  minHeight = 640,
  fill = false,
  uploadScene = 'attachment',
}: {
  value: string;
  onChange: (markdown: string) => void;
  /** 点击编辑器内置保存按钮时回调（外层保存流程保持一致） */
  onSave?: () => void;
  minHeight?: number;
  /** 填满父容器高度（父容器需为有界的 flex 列布局） 内部面板滚动 页面不出现滚动条 */
  fill?: boolean;
  /** 图片上传归档场景：文章编辑器传 post，其他保持默认 */
  uploadScene?: 'attachment' | 'post';
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const elementRef = useRef<MomarkElement | null>(null);
  // 统一上传弹窗：编辑器内粘贴 / 拖拽的图片也走这里，可先选存储库再上传
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTab, setUploadTab] = useState<'upload' | 'library'>('upload');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  // 当前上传类别：来自 Momark「插入文件」菜单（图片 / 音频 / 视频 / PDF / Word / 其他文件）
  const [uploadKind, setUploadKind] = useState<FileKind>('image');
  const uploadKindRef = useRef<FileKind>('image');
  // 编辑器在等 uploadFile 的返回值：上传成功后 resolve，取消则 reject
  const pendingRef = useRef<{ resolve: (url: string) => void; reject: (err: Error) => void } | null>(null);
  const requestUploadRef = useRef<(file: File) => Promise<string>>(() =>
    Promise.reject(new Error('编辑器未就绪'))
  );
  requestUploadRef.current = (file) =>
    new Promise<string>((resolve, reject) => {
      // 上一张还没处理完又来了新文件：先让旧的失败，避免编辑器一直等
      pendingRef.current?.reject(new Error('已有图片在上传'));
      pendingRef.current = { resolve, reject };
      setUploadTab('upload');
      setPendingFile(file);
      setUploadOpen(true);
    });
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const lastEmitted = useRef(value);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  // 内容从外部变化（非编辑器自身输入）时同步回编辑器
  useEffect(() => {
    const el = elementRef.current;
    if (!el || value === lastEmitted.current) return;
    if (el.getAttribute('value') !== value) {
      el.setAttribute('value', value);
    }
    lastEmitted.current = value;
  }, [value]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let element: MomarkElement | null = null;

    loadMomarkEditor()
      .then(() => {
        if (disposed) return;

        const el = document.createElement('momark-editor') as MomarkElement;
        el.setAttribute('value', lastEmitted.current);
        el.setAttribute('theme', 'light');
        el.setAttribute('default-mode', 'split');
        el.setAttribute('save-format', 'md');
        el.style.display = 'block';
        el.style.width = '100%';
        if (fill) {
          el.dataset.fill = 'true';
          el.style.flex = '1 1 0%';
          el.style.height = '100%';
          el.style.minHeight = '0';
        } else {
          // 移动端 Momark 会把内部 shell 的 min-height 清零，仅设 min-height 会让 shell 高度塌成 0
          // 这里显式给宿主高度，保证 shell 的 height:100% 能解析出实际像素
          el.style.height = `${minHeight}px`;
          el.style.minHeight = `${minHeight}px`;
        }
        el.uploadFile = (file, kind) => {
          const nextKind = normalizeFileKind(kind);
          uploadKindRef.current = nextKind;
          setUploadKind(nextKind);
          return requestUploadRef.current(file);
        };

        el.addEventListener('momark:change', (event: Event) => {
          const detail = (event as CustomEvent<{ markdown?: string }>).detail;
          if (typeof detail?.markdown !== 'string') return;
          lastEmitted.current = detail.markdown;
          onChangeRef.current(detail.markdown);
        });

        el.addEventListener('momark:save', () => {
          onSaveRef.current?.();
        });

        host.appendChild(el);
        element = el;
        elementRef.current = el;

        // Momark 内置「插入文件」菜单：文件类菜单项不发原生文件选择框，直接弹统一上传弹窗
        const handleFilesMenuClick = (event: MouseEvent) => {
          const target = event.target instanceof Element ? event.target : null;
          const item = target?.closest('[data-momark-panel="files"] button');
          if (!item) return;
          const panel = item.closest('[data-momark-panel="files"]');
          const index = panel
            ? Array.from(panel.querySelectorAll<HTMLButtonElement>('button')).indexOf(
                item as HTMLButtonElement
              )
            : -1;
          const kind =
            FILES_PANEL_LABELS[(item.textContent || '').trim()] ??
            FILES_PANEL_INDEX_KINDS[index];
          if (!kind) return;
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          // 收起下拉面板（面板此时仍开着，再点一次触发按钮关闭）
          const trigger = el.querySelector('[data-momark-tool="files"]') as HTMLElement | null;
          window.setTimeout(() => {
            if (panel?.isConnected) trigger?.click();
          }, 0);
          uploadKindRef.current = kind;
          setUploadKind(kind);
          pendingRef.current = null;
          setPendingFile(null);
          setUploadTab('upload');
          setUploadOpen(true);
        };
        el.addEventListener('click', handleFilesMenuClick, true);

        mountPluginTools(el);
        mountAttachmentTool(el, () => {
          uploadKindRef.current = 'image';
          setUploadKind('image');
          pendingRef.current = null;
          setPendingFile(null);
          setUploadTab('library');
          setUploadOpen(true);
        });
      })
      .catch((err) => {
        console.error('[MomarkEditor]', err);
      });

    return () => {
      disposed = true;
      if (element) {
        element.remove();
        elementRef.current = null;
      }
    };
    // 仅在挂载时创建一次，内容初值走 value 属性
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div
        ref={hostRef}
        className={`momark-editor-host anim-fade-in ${fill ? 'flex min-h-0 flex-1 flex-col' : ''}`}
      />
      {/* 统一上传弹窗：上传图片 / 从附件库插入（选中后写入 Markdown） */}
      <UploadDialog
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          setPendingFile(null);
          const pending = pendingRef.current;
          pendingRef.current = null;
          pending?.reject(new Error('已取消上传'));
        }}
        title={
          uploadTab === 'library'
            ? uploadKind === 'image'
              ? '从附件库插入图片'
              : '从附件库插入文件'
            : FILE_KIND_CONFIG[uploadKind].title
        }
        accept={FILE_KIND_CONFIG[uploadKind].accept}
        scene={uploadScene}
        initialFile={pendingFile}
        initialTab={uploadTab}
        onSelect={(url, _source, meta) => {
          const pending = pendingRef.current;
          pendingRef.current = null;
          // Momark 菜单选文件 / 粘贴 / 拖拽：把 URL 交回编辑器，由它按 kind 自己插入
          if (pending) {
            pending.resolve(url);
            return;
          }
          const el = elementRef.current;
          if (!el) return;
          el.insertText(buildInsertMarkdown(uploadKindRef.current, url, meta?.name, meta?.mimeType));
          el.focus();
        }}
      />
    </>
  );
}

// 宿主内置工具：工具栏「附件库」按钮，点击唤起统一附件选择器
function mountAttachmentTool(el: MomarkElement, openPicker: () => void) {
  let attempt = 0;
  const tryAdd = () => {
    if (getToolIds(el).includes(ATTACHMENT_TOOL_ID)) return;
    const added = el.addTool(
      {
        id: ATTACHMENT_TOOL_ID,
        label: '附件库',
        icon: ATTACHMENT_ICON,
        tooltip: '从附件库插入图片',
        onClick: () => openPicker(),
      },
      'emoji'
    );
    // 工具栏可能还没初始化完成 重试几次
    if (!added && attempt < 8) {
      attempt += 1;
      window.setTimeout(tryAdd, 300);
    }
  };
  tryAdd();
}

// 插件图标：仅接受内联 SVG，其余回退到内置拼图图标
function resolvePluginIcon(icon?: string): string {
  if (typeof icon === 'string') {
    const trimmed = icon.trim();
    if (trimmed.startsWith('<svg') && !/<script/i.test(trimmed)) return trimmed;
  }
  return PLUGIN_ICON;
}

// 菜单项图标：非法或未提供时不渲染图标
function resolveItemIcon(icon?: string): string | undefined {
  if (typeof icon === 'string') {
    const trimmed = icon.trim();
    if (trimmed.startsWith('<svg') && !/<script/i.test(trimmed)) return trimmed;
  }
  return undefined;
}

function normalizeItemId(toolId: string, key: string): string {
  const raw = `${toolId}-item-${key}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return /^[a-z]/.test(raw) ? raw : `i-${raw}`;
}

// 插入模板变量：{selection} 当前选中内容，{text} 当前全文
function fillTemplate(template: string, selection: string, text: string): string {
  return template.split('{selection}').join(selection).split('{text}').join(text);
}

// 请求插件自身 customApi，取返回文本
async function requestToolText(
  pluginSlug: string,
  request: EditorToolRequest,
  action: string,
  selection: string,
  text: string
): Promise<string> {
  const suffix = request.path.startsWith('/') ? request.path : `/${request.path}`;
  const method = request.method === 'GET' ? 'GET' : 'POST';
  const res = await fetch(`/api/plugin/${encodeURIComponent(pluginSlug)}${suffix}`, {
    method,
    credentials: 'same-origin',
    headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: method === 'POST' ? JSON.stringify({ action, selection, text }) : undefined,
  });
  if (!res.ok) throw new Error(`插件接口返回 ${res.status}`);
  const raw = await res.text();
  if (!raw) return '';
  try {
    const data = JSON.parse(raw) as unknown;
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      for (const field of ['text', 'markdown', 'content']) {
        if (typeof record[field] === 'string') return record[field] as string;
      }
    }
    return '';
  } catch {
    return raw;
  }
}

// 执行插件动作：request > wrap > insert
async function runEditorAction(def: EditorToolItem, ctx: ToolbarContext, pluginSlug: string) {
  const selection = ctx.getSelection().text;
  try {
    if (def.request) {
      ctx.setState?.({ loading: true });
      try {
        const result = await requestToolText(pluginSlug, def.request, def.key, selection, ctx.getText());
        if (!result) return;
        if (def.request.apply === 'replace') ctx.replaceSelection(result);
        else ctx.insert(result);
      } finally {
        ctx.setState?.({ loading: false });
      }
      return;
    }
    if (def.wrap) {
      ctx.replaceSelection(`${def.wrap[0]}${selection}${def.wrap[1]}`);
      return;
    }
    if (def.insert) {
      ctx.insert(fillTemplate(def.insert, selection, ctx.getText()));
    }
  } catch (err) {
    console.error('[MomarkEditor] 插件工具执行失败', err);
  }
}

// 把插件定义映射为 Momark 工具栏条目（items 非空时渲染为下拉菜单）
function buildMomarkTool(action: EditorAction): Record<string, unknown> {
  const id = normalizeToolId(action.pluginSlug, action.key);
  const items = Array.isArray(action.items)
    ? action.items.map((item) => ({
        id: normalizeItemId(id, item.key),
        label: item.label,
        icon: resolveItemIcon(item.icon),
        shortcut: item.shortcut,
        onClick: (ctx: ToolbarContext) => {
          void runEditorAction(item, ctx, action.pluginSlug);
        },
      }))
    : [];
  const base = {
    id,
    label: action.label,
    icon: resolvePluginIcon(action.icon),
    tooltip: action.tooltip || (action.shortcut ? `${action.label}（${action.shortcut}）` : action.label),
  };
  if (items.length > 0) {
    return { ...base, panel: 'menu', items };
  }
  return {
    ...base,
    onClick: (ctx: ToolbarContext) => {
      void runEditorAction(action, ctx, action.pluginSlug);
    },
  };
}

// 插件 editorCreate 扩展点：把插件按钮注册到 Momark 工具栏
function mountPluginTools(el: MomarkElement) {
  fetch('/api/plugin/editor-actions')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const actions: EditorAction[] = Array.isArray(data?.list) ? data.list : [];
      if (actions.length === 0) return;

      let attempt = 0;
      const tryAdd = () => {
        const allAdded = actions.every((action) => {
          const id = normalizeToolId(action.pluginSlug, action.key);
          if (getToolIds(el).includes(id)) return true;
          return el.addTool(buildMomarkTool(action), action.after || 'emoji');
        });
        if (!allAdded && attempt < 8) {
          attempt += 1;
          window.setTimeout(tryAdd, 300);
        }
      };
      tryAdd();
    })
    .catch(() => {
      /* 插件系统未就绪时忽略 */
    });
}

function getToolIds(el: MomarkElement): string[] {
  const api = el as MomarkElement & { getTools?: () => { id: string }[] };
  if (typeof api.getTools !== 'function') return [];
  return api.getTools().map((tool) => tool.id);
}
