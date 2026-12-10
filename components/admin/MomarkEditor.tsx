// components/admin/MomarkEditor.tsx — Momark 后台 Markdown 编辑器（Web Component 接入）
// 通过 /momark/momark-editor.js 注册 <momark-editor>，离线加载全部资源
'use client';

import { useEffect, useRef } from 'react';

type MomarkUpload = (file: File, kind: string) => Promise<string> | string;

interface MomarkElement extends HTMLElement {
  uploadFile?: MomarkUpload;
  insertText: (text: string) => boolean;
  replaceSelection: (text: string) => boolean;
  focus: () => void;
  addTool: (tool: Record<string, unknown>, after?: string) => boolean;
}

interface EditorAction {
  pluginSlug: string;
  key: string;
  label: string;
  icon?: string;
  insert?: string;
  wrap?: [string, string];
  shortcut?: string;
}

const PLUGIN_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.23 8.77c.24-.24.581-.353.917-.303.515.077.877.528 1.073 1.01a2.5 2.5 0 1 0 3.259-3.259c-.482-.196-.933-.558-1.01-1.073-.05-.336.062-.676.303-.917l1.525-1.525A2.402 2.402 0 0 1 12 1.998c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02Z"/></svg>';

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

async function uploadFile(file: File): Promise<string> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/upload', { method: 'POST', body: fd });
  const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !data?.url) {
    throw new Error(data?.error || '文件上传失败');
  }
  return data.url;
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
}: {
  value: string;
  onChange: (markdown: string) => void;
  /** 点击编辑器内置保存按钮时回调（外层保存流程保持一致） */
  onSave?: () => void;
  minHeight?: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const elementRef = useRef<MomarkElement | null>(null);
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
        el.style.minHeight = `${minHeight}px`;
        el.uploadFile = uploadFile;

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

        mountPluginTools(el);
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

  return <div ref={hostRef} className="momark-editor-host anim-fade-in" />;
}

// 插件图标：仅接受内联 SVG，其余回退到内置拼图图标
function resolvePluginIcon(icon?: string): string {
  if (typeof icon === 'string') {
    const trimmed = icon.trim();
    if (trimmed.startsWith('<svg') && !/<script/i.test(trimmed)) return trimmed;
  }
  return PLUGIN_ICON;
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
          return el.addTool(
            {
              id,
              label: action.label,
              icon: resolvePluginIcon(action.icon),
              tooltip: action.shortcut ? `${action.label}（${action.shortcut}）` : action.label,
              after: 'emoji',
              onClick: (ctx: {
                insert: (text: string) => boolean;
                replaceSelection: (text: string) => boolean;
                getSelection: () => { text: string };
              }) => {
                const selection = ctx.getSelection().text;
                let text = action.insert ? action.insert.replace('{selection}', selection) : selection;
                if (action.wrap) text = `${action.wrap[0]}${selection}${action.wrap[1]}`;
                if (!text) return;
                if (action.wrap) ctx.replaceSelection(text);
                else ctx.insert(text);
              },
            },
            'emoji'
          );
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
