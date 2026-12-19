'use client';

// components/shared/CaptchaBridge.tsx — 页面小组件借用宿主验证组件
// HTML 页面在沙箱 iframe 里拿不到 React 组件，页面脚本可调用 window.RNCaptcha.request()
// 请求父页面弹出统一人机验证，通过后父页面把验证码 / Turnstile token 回传给 iframe，
// 小组件再用它继续自己的提交（服务端仍按场景校验）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import CaptchaField, { type CaptchaPayload } from './CaptchaField';

interface PendingRequest {
  id: string;
  scene: 'link-apply' | 'comment';
  source: MessageEventSource | null;
}

export default function CaptchaBridge() {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [error, setError] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const payloadRef = useRef<CaptchaPayload>({});

  const reply = useCallback((req: PendingRequest, data: Record<string, unknown>) => {
    const target = req.source as Window | null;
    target?.postMessage({ type: 'rn:captcha:result', id: req.id, ...data }, '*');
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || data.type !== 'rn:captcha:request') return;
      if (event.origin !== window.location.origin && event.origin !== 'null') return;
      payloadRef.current = {};
      setError('');
      setResetKey((k) => k + 1);
      setPending({
        id: String(data.id ?? ''),
        scene: data.scene === 'comment' ? 'comment' : 'link-apply',
        source: event.source,
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleChange = (payload: CaptchaPayload) => {
    payloadRef.current = payload;
    // 站点未启用人机验证：直接放行
    if (payload.enabled === false && pending) {
      reply(pending, { disabled: true });
      setPending(null);
    }
  };

  const confirm = () => {
    if (!pending) return;
    const p = payloadRef.current;
    if (p.enabled !== false && !p.code && !p.turnstileToken) {
      setError('请先完成人机验证');
      return;
    }
    reply(pending, { code: p.code ?? '', token: p.turnstileToken ?? '' });
    setPending(null);
  };

  const cancel = () => {
    if (pending) reply(pending, { cancelled: true });
    setPending(null);
  };

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (!pending) return null;

  return (
    <div
      className="anim-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={cancel}
    >
      <div
        className="anim-fade-in-up w-full max-w-sm rounded-lg border border-line bg-bg p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" />
            人机验证
          </h3>
          <button
            type="button"
            onClick={cancel}
            className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-95"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3">
          <CaptchaField
            scene={pending.scene}
            endpoint="/api/captcha"
            resetKey={resetKey}
            onChange={handleChange}
          />
          {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={cancel}
            className="rounded border border-line px-3 py-1.5 text-sm text-fg-muted transition-all duration-200 hover:text-fg active:scale-[0.98]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={confirm}
            className="rounded bg-primary px-3 py-1.5 text-sm text-white transition-all duration-200 hover:opacity-90 active:scale-[0.98]"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
}
