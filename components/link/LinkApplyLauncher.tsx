'use client';

// components/link/LinkApplyLauncher.tsx — 页面小组件里点「填写申请」时，在父页面用统一表单弹框
// 小组件正文渲染在沙箱 iframe 里，无法直接使用 React 表单与统一人机验证，
// 因此由 iframe 通过 postMessage 通知父页面，这里弹出与友链页完全一致的申请表单。
import { useEffect, useState } from 'react';
import { Send, X } from 'lucide-react';
import LinkApplyForm, {
  type ApplyContactVerify,
  type LinkApplyFields,
} from './LinkApplyForm';

interface ApplyConfig {
  enabled: boolean;
  fields: LinkApplyFields;
  verify: ApplyContactVerify;
  requireLogin: boolean;
  /** 申请需要验证联系方式（登录用户同样需要验证） */
  requireContact?: boolean;
  /** 申请条款：填写后表单先被条款覆盖，同意后才显示表单 */
  terms?: string | null;
  viewer: { email: string; phone: string; emailVerified: boolean; phoneVerified: boolean } | null;
}

export default function LinkApplyLauncher() {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<ApplyConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // 监听页面小组件 iframe 发来的打开请求
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'rn:form:open' || event.data?.form !== 'link-apply') return;
      // srcdoc 沙箱 iframe 的 origin 可能是 null，其余情况必须同源
      if (event.origin !== window.location.origin && event.origin !== 'null') return;
      setOpen(true);
      setLoading(true);
      setError('');
      fetch('/api/links/apply-config', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error('加载申请配置失败'))))
        .then((data) => setConfig(data as ApplyConfig))
        .catch((err) => setError((err as Error).message))
        .finally(() => setLoading(false));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="anim-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={() => setOpen(false)}
    >
      <div
        className="anim-fade-in-up max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-lg border border-line bg-bg p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Send className="h-4 w-4 text-primary" />
            申请友链
          </h3>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-95"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3">
          {loading && <p className="py-6 text-center text-sm text-fg-muted">加载中</p>}
          {!loading && error && <p className="py-6 text-center text-sm text-red-500">{error}</p>}
          {!loading && !error && config && !config.enabled && (
            <p className="py-6 text-center text-sm text-fg-muted">站点当前未开放友链申请</p>
          )}
          {!loading && !error && config && config.enabled && (
            <LinkApplyForm
              enabled
              fields={config.fields}
              verify={config.verify}
              requireLogin={config.requireLogin}
              requireContact={config.requireContact === true}
              viewer={config.viewer}
              terms={config.terms ?? null}
            />
          )}
        </div>
      </div>
    </div>
  );
}
