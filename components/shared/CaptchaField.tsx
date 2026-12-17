'use client';

// components/shared/CaptchaField.tsx — 全站通用人机验证组件
// 读取后台「设置 → 安全验证」的配置，自动渲染图形字符 / 算术 / Cloudflare Turnstile
// 父组件通过 onChange 拿到验证码或 Turnstile token，提交时一并传给服务端校验
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';

export interface CaptchaPayload {
  /** 当前站点是否启用人机验证 */
  enabled?: boolean;
  code?: string;
  turnstileToken?: string;
}

interface Props {
  onChange: (payload: CaptchaPayload) => void;
  /** 业务场景：不同场景在后台有独立开关 */
  scene?: 'link-apply';
  /** 提交失败后递增该值可刷新验证码 */
  resetKey?: number;
  className?: string;
}

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

function getTurnstile(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

async function loadTurnstileScript(): Promise<TurnstileApi | undefined> {
  if (getTurnstile()) return getTurnstile();
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-rn-turnstile]');
    if (existing) {
      const timer = window.setInterval(() => {
        if (getTurnstile()) {
          window.clearInterval(timer);
          resolve();
        }
      }, 200);
      window.setTimeout(() => {
        window.clearInterval(timer);
        resolve();
      }, 8000);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.dataset.rnTurnstile = '1';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('turnstile load failed'));
    document.head.appendChild(script);
  });
  return getTurnstile();
}

export default function CaptchaField({ onChange, scene = 'link-apply', resetKey = 0, className }: Props) {
  const [type, setType] = useState<'ALPHANUMERIC' | 'ARITHMETIC' | 'TURNSTILE' | 'OFF' | null>(null);
  const [svg, setSvg] = useState('');
  const [siteKey, setSiteKey] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileIdRef = useRef('');

  // 刷新图形验证码：重新签发 token（Cookie 由接口写入）
  const refreshImage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/captcha?scene=${encodeURIComponent(scene)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '验证码加载失败');
      if (!data.enabled) {
        setType('OFF');
        onChange({ enabled: false });
        return;
      }
      if (data.type === 'TURNSTILE') {
        setType('TURNSTILE');
        setSiteKey(data.siteKey || '');
        return;
      }
      setType(data.type);
      setSvg(data.svg);
      setCode('');
      onChange({ enabled: true });
    } catch (err) {
      setError((err as Error).message || '验证码加载失败');
    }
    setLoading(false);
  }, [onChange, scene]);

  useEffect(() => {
    void refreshImage();
    // onChange 由父组件每次渲染重建时不应触发重复签发，这里只依赖 resetKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Turnstile 渲染
  useEffect(() => {
    if (type !== 'TURNSTILE' || !siteKey) return;
    let disposed = false;
    void (async () => {
      try {
        const api = await loadTurnstileScript();
        if (!api || disposed || !turnstileRef.current) return;
        if (turnstileIdRef.current) {
          try {
            api.remove(turnstileIdRef.current);
          } catch {
            /* 已移除 */
          }
        }
        turnstileIdRef.current = api.render(turnstileRef.current, {
          sitekey: siteKey,
          theme: 'auto',
          callback: (token: string) => {
            setError('');
            onChange({ enabled: true, turnstileToken: token });
          },
          'expired-callback': () => onChange({ enabled: true }),
          'error-callback': () => setError('人机验证加载失败 请重试'),
        });
      } catch {
        setError('人机验证加载失败 请刷新页面重试');
      }
    })();
    return () => {
      disposed = true;
    };
  }, [type, siteKey, onChange]);

  if (type === 'OFF' || type === null) return null;

  if (type === 'TURNSTILE') {
    return (
      <div className={`${className ?? ''} space-y-1`}>
        <div ref={turnstileRef} className="anim-fade-in min-h-[65px]" />
        {error && <p className="text-xs text-red-500">{error}</p>}
      </div>
    );
  }

  return (
    <div className={`${className ?? ''} anim-fade-in-up space-y-1`}>
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
        <input
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            onChange({ enabled: true, code: e.target.value });
          }}
          placeholder={type === 'ARITHMETIC' ? '计算结果 *' : '验证码 *'}
          className={inputClass}
          maxLength={10}
          inputMode={type === 'ARITHMETIC' ? 'numeric' : 'text'}
        />
        <button
          type="button"
          onClick={refreshImage}
          title="换一张"
          className="relative flex h-[38px] w-[104px] shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-bg-secondary transition-all duration-200 hover:border-primary/40 active:scale-95"
        >
          {svg && !loading ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={svg} alt="验证码" className="h-full w-full object-cover" />
          ) : (
            <Loader2 className={`h-4 w-4 text-fg-muted ${loading ? 'animate-spin' : ''}`} />
          )}
        </button>
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
