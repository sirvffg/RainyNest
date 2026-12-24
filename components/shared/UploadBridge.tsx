// components/shared/UploadBridge.tsx — 宿主统一上传窗口的全局桥接
// 插件后台页面 / 用户中心页面 / 前台插件页面不能自己实现上传，
// 统一调用 window.RNUpload.open(options)（或同源 iframe 里 postMessage { type: 'rn:upload:open' }）
// 唤起宿主 UploadDialog，上传完成后返回地址列表。
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import UploadDialog from '@/components/shared/UploadDialog';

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

export default function UploadBridge() {
  const [dialog, setDialog] = useState<{ options: PluginUploadOptions; multiple: boolean } | null>(null);
  const activeRef = useRef<ActiveUpload | null>(null);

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
  }, []);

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
