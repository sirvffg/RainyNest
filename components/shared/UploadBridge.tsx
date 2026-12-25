// components/shared/UploadBridge.tsx — 宿主统一上传窗口的全局桥接
// 插件后台页面 / 用户中心页面 / 前台插件页面不能自己实现上传，
// 统一调用 window.RNUpload.open(options)（或同源 iframe 里 postMessage { type: 'rn:upload:open' }）
// mode="dialog"（后台、个人中心）：唤起 UploadDialog，可选存储库；
// mode="direct"（前台站点）：不管插件还是系统场景，都直接弹系统文件选择框并上传到设置里为该场景指定的存储库。
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import UploadDialog from '@/components/shared/UploadDialog';
import { uploadFile } from '@/lib/upload/client';

export interface PluginUploadOptions {
  /** 上传场景：插件页面场景 plugin:admin|uc|frontend:<slug>:<path> */
  scene?: string;
  title?: string;
  accept?: string;
  multiple?: boolean;
  showLibrary?: boolean;
  showUrlImport?: boolean;
  folder?: string;
}

export interface PluginUploadResult {
  ok: boolean;
  urls: string[];
  url?: string;
  error?: string;
}

declare global {
  interface Window {
    RNUpload?: {
      open: (options?: PluginUploadOptions) => Promise<PluginUploadResult>;
    };
  }
}

interface ActiveUpload {
  requestId: string;
  urls: string[];
  resolve?: (result: PluginUploadResult) => void;
  source?: Window | MessagePort | ServiceWorker | null;
  origin?: string;
}

function sanitizeOptions(raw: unknown): PluginUploadOptions {
  if (!raw || typeof raw !== 'object') return {};
  const record = raw as Record<string, unknown>;
  const options: PluginUploadOptions = {};
  if (typeof record.scene === 'string' && record.scene.trim()) {
    options.scene = record.scene.trim().slice(0, 200);
  }
  if (typeof record.title === 'string' && record.title.trim()) {
    options.title = record.title.trim().slice(0, 80);
  }
  if (typeof record.accept === 'string' && record.accept.trim()) {
    options.accept = record.accept.trim().slice(0, 200);
  }
  if (typeof record.folder === 'string' && record.folder.trim()) {
    options.folder = record.folder.trim().slice(0, 80);
  }
  if (record.multiple === true) options.multiple = true;
  if (record.showLibrary === false) options.showLibrary = false;
  if (record.showUrlImport === false) options.showUrlImport = false;
  return options;
}

function replyToSource(active: ActiveUpload, result: PluginUploadResult): void {
  if (!active.source || !active.origin) return;
  try {
    (active.source as Window).postMessage(
      { type: 'rn:upload:result', requestId: active.requestId, ...result },
      active.origin
    );
  } catch {
    // iframe 已关闭或不可达，忽略
  }
}

// ─── 前台场景直传：不弹选择窗口，直接选文件并上传到场景配置的存储库 ───

interface PolicyItem {
  id: string;
  maxSize?: number;
}

function isFrontendScene(scene: string | undefined): boolean {
  return typeof scene === 'string' && scene.startsWith('plugin:frontend:');
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function uploadDirectFiles(
  allFiles: File[],
  options: PluginUploadOptions
): Promise<PluginUploadResult> {
  const query = options.scene ? `?scene=${encodeURIComponent(options.scene)}` : '';
  let policies: PolicyItem[] = [];
  let maxMb = 0;
  let allowedExts: string[] = [];
  let sceneDefault = '';
  try {
    const res = await fetch(`/api/upload/policies${query}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as {
        list?: PolicyItem[];
        maxMb?: number;
        allowedExts?: string[];
        defaults?: { scene?: string | null };
      };
      policies = Array.isArray(data.list) ? data.list : [];
      maxMb = Number(data.maxMb) || 0;
      allowedExts = Array.isArray(data.allowedExts) ? data.allowedExts : [];
      sceneDefault = data.defaults?.scene || '';
    }
  } catch {
    // 策略读取失败不拦截，服务端仍会按默认存储库与规则校验
  }
  const policyId =
    sceneDefault && policies.some((item) => item.id === sceneDefault)
      ? sceneDefault
      : policies[0]?.id || null;
  const globalBytes = maxMb > 0 ? maxMb * 1024 * 1024 : 0;
  const policyBytes = policies.find((item) => item.id === policyId)?.maxSize ?? 0;
  const limitBytes =
    globalBytes > 0 && policyBytes > 0 ? Math.min(globalBytes, policyBytes) : globalBytes || policyBytes;
  const acceptParts = (options.accept ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const typeAllowed = (file: File) => {
    const name = file.name.toLowerCase();
    const index = name.lastIndexOf('.');
    const ext = index >= 0 ? name.slice(index + 1) : '';
    if (allowedExts.length > 0 && !allowedExts.includes(ext)) return false;
    if (acceptParts.length === 0 || !file.type) return true;
    const mime = file.type.toLowerCase();
    return acceptParts.some((part) => {
      if (part.startsWith('.')) return `.${ext}` === part;
      if (part.endsWith('/*')) return mime.startsWith(part.slice(0, -1));
      return mime === part;
    });
  };

  const selected = options.multiple === true ? allFiles : allFiles.slice(0, 1);
  const urls: string[] = [];
  const errors: string[] = [];
  for (const file of selected) {
    if (limitBytes > 0 && file.size > limitBytes) {
      errors.push(`${file.name} 超过单文件上限 ${formatSize(limitBytes)}`);
      continue;
    }
    if (!typeAllowed(file)) {
      errors.push(`${file.name} 不支持的文件类型`);
      continue;
    }
    try {
      const data = await uploadFile(file, {
        policyId,
        scene: options.scene,
        folder: options.folder,
      });
      urls.push(data.url);
    } catch (err) {
      errors.push(`${file.name} ${err instanceof Error ? err.message : '上传失败'}`);
    }
  }
  if (urls.length === 0) {
    return { ok: false, urls: [], error: errors.join('；') || '上传失败 请重试' };
  }
  return errors.length > 0
    ? { ok: true, urls, url: urls[0], error: errors.join('；') }
    : { ok: true, urls, url: urls[0] };
}

/** 直接弹出系统文件选择框并上传；必须在用户点击手势内同步调用 */
function pickAndUploadDirect(options: PluginUploadOptions): Promise<PluginUploadResult> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (options.accept) input.accept = options.accept;
    input.multiple = options.multiple === true;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.top = '0';
    input.style.opacity = '0';
    document.body.appendChild(input);

    let settled = false;
    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (focusTimer) clearTimeout(focusTimer);
      window.removeEventListener('focus', onWindowFocus);
      input.remove();
    };
    const done = (result: PluginUploadResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const onWindowFocus = () => {
      // 部分浏览器取消选择不会触发 cancel/change：窗口重新获得焦点后确认
      focusTimer = setTimeout(() => {
        if (!input.files || input.files.length === 0) {
          done({ ok: false, urls: [], error: '已取消上传' });
        }
      }, 500);
    };
    input.addEventListener('cancel', () => done({ ok: false, urls: [], error: '已取消上传' }));
    input.addEventListener('change', () => {
      if (focusTimer) clearTimeout(focusTimer);
      const files = input.files ? Array.from(input.files) : [];
      if (files.length === 0) {
        done({ ok: false, urls: [], error: '已取消上传' });
        return;
      }
      uploadDirectFiles(files, options)
        .then(done)
        .catch((err) =>
          done({ ok: false, urls: [], error: err instanceof Error ? err.message : '上传失败 请重试' })
        );
    });
    window.addEventListener('focus', onWindowFocus);
    input.click();
  });
}

export default function UploadBridge({ mode = 'dialog' }: { mode?: 'dialog' | 'direct' }) {
  const [dialog, setDialog] = useState<{ options: PluginUploadOptions; multiple: boolean } | null>(null);
  const activeRef = useRef<ActiveUpload | null>(null);
  const directMode = mode === 'direct';

  const finish = useCallback((urls: string[]) => {
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    setDialog(null);
    const list = urls.slice();
    const result: PluginUploadResult = { ok: list.length > 0, urls: list, url: list[0] };
    if (active.resolve) {
      active.resolve(result);
      return;
    }
    replyToSource(active, result);
  }, []);

  useEffect(() => {
    // 直接调用：同页插件页面（后台 / 用户中心 / 前台）用 Promise 拿结果
    window.RNUpload = {
      open: (rawOptions?: PluginUploadOptions) => {
        const options = sanitizeOptions(rawOptions);
        // 前台站点或前台场景：不显示选择界面，直接弹文件选择框上传到设置里为该场景指定的存储库
        if (directMode || isFrontendScene(options.scene)) return pickAndUploadDirect(options);
        const requestId = `rn-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        return new Promise<PluginUploadResult>((resolve) => {
          if (activeRef.current) {
            resolve({ ok: false, urls: [], error: '已有上传窗口打开 请先完成或关闭' });
            return;
          }
          activeRef.current = { requestId, urls: [], resolve };
          setDialog({ options, multiple: options.multiple === true });
        });
      },
    };

    // 同源 iframe 里：postMessage { type: 'rn:upload:open', requestId, options }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; requestId?: string; options?: unknown } | null;
      if (!data || data.type !== 'rn:upload:open') return;
      const options = sanitizeOptions(data.options);
      const requestId =
        typeof data.requestId === 'string' && data.requestId
          ? data.requestId.slice(0, 80)
          : `rn-upload-${Date.now().toString(36)}`;
      if (directMode || isFrontendScene(options.scene)) {
        pickAndUploadDirect(options).then((result) =>
          replyToSource(
            {
              requestId,
              urls: [],
              source: event.source as Window | null,
              origin: event.origin,
            },
            result
          )
        );
        return;
      }
      if (activeRef.current) {
        replyToSource(
          {
            requestId,
            urls: [],
            source: event.source as Window | null,
            origin: event.origin,
          },
          { ok: false, urls: [], error: '已有上传窗口打开 请先完成或关闭' }
        );
        return;
      }
      activeRef.current = {
        requestId,
        urls: [],
        source: event.source as Window | null,
        origin: event.origin,
      };
      setDialog({ options, multiple: options.multiple === true });
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (window.RNUpload) delete window.RNUpload;
      activeRef.current = null;
    };
  }, [directMode]);

  if (!dialog) return null;

  return (
    <UploadDialog
      open
      onClose={() => finish(activeRef.current?.urls ?? [])}
      onSelect={(url) => {
        const active = activeRef.current;
        if (active) active.urls.push(url);
      }}
      title={dialog.options.title || '上传文件'}
      accept={dialog.options.accept}
      multiple={dialog.multiple}
      scene={dialog.options.scene}
      folder={dialog.options.folder}
      showLibrary={dialog.options.showLibrary !== false}
      showUrlImport={dialog.options.showUrlImport !== false}
    />
  );
}
