'use client';

// components/shared/CaptchaField.tsx — 全站通用人机验证组件
// 读取后台「设置 → 安全验证」的配置，自动渲染图形字符 / 算术 / Cloudflare Turnstile
// 父组件通过 onChange 拿到验证码或 Turnstile token，提交时一并传给服务端校验
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, ShieldCheck } from 'lucide-react';

export interface CaptchaPayload {
  /** 当前站点是否启用人机验证 */
  enabled?: boolean;
  code?: string;
  turnstileToken?: string;
}

interface Props {
  onChange: (payload: CaptchaPayload) => void;
  /** 业务场景：不同场景在后台有独立开关 */
  scene?: 'link-apply' | 'comment' | 'guestbook' | 'login' | 'register' | 'forgot-password' | 'ban-appeal';
  /** 签发接口：评论使用 /api/comments/captcha（按用户角色决定是否必填），其余共用 /api/captcha */
  endpoint?: string;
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
        // 脚本存在但始终没初始化成功：移除它，让重试能重新加载
        if (!getTurnstile()) existing.remove();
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

export default function CaptchaField({
  onChange,
  scene = 'link-apply',
  endpoint = '/api/captcha',
  resetKey = 0,
  className,
}: Props) {
  const [type, setType] = useState<'ALPHANUMERIC' | 'ARITHMETIC' | 'TURNSTILE' | 'OFF' | null>(null);
  const [svg, setSvg] = useState('');
  const [siteKey, setSiteKey] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // 组件内部重试计数：重新签发验证码 / 重建 Turnstile
  const [reloadKey, setReloadKey] = useState(0);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileIdRef = useRef('');

  // 父组件的 onChange 通常是内联函数，每次渲染都是新引用
  // 用 ref 保存最新回调，避免它进入依赖数组导致 Turnstile 被反复销毁重建
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const emit = useCallback((payload: CaptchaPayload) => {
    onChangeRef.current(payload);
  }, []);

  // 刷新图形验证码：重新签发 token（Cookie 由接口写入）
  const refreshImage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const sep = endpoint.includes('?') ? '&' : '?';
      const res = await fetch(`${endpoint}${sep}scene=${encodeURIComponent(scene)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '验证码加载失败');
      // 两个接口的字段命名不同：/api/captcha 返回 enabled，评论接口返回 required
      const enabled = data.enabled ?? data.required;
      if (!enabled) {
        setType('OFF');
        emit({ enabled: false });
        return;
      }
      if (data.type === 'TURNSTILE') {
        setType('TURNSTILE');
        setSiteKey(data.siteKey || '');
        if (!data.siteKey) setError('站点未配置 Turnstile Site Key');
        return;
      }
      setType(data.type);
      setSvg(data.svg);
      setCode('');
      emit({ enabled: true });
    } catch (err) {
      setError((err as Error).message || '验证码加载失败');
    }
    setLoading(false);
  }, [emit, endpoint, scene]);

  useEffect(() => {
    void refreshImage();
  }, [refreshImage, resetKey, reloadKey]);

  // 加载失败后手动重试
  const retry = useCallback(() => {
    setError('');
    setReloadKey((k) => k + 1);
  }, []);

  // Turnstile 渲染：type / Site Key / resetKey 变化时重建，保证提交成功后拿到新 token
  useEffect(() => {
    if (type !== 'TURNSTILE' || !siteKey) return;
    let disposed = false;
    // 重建前先清掉旧 token，避免父组件继续使用已被消费的凭证
    emit({ enabled: true });
    void (async () => {
      try {
        const api = await loadTurnstileScript();
        if (disposed) return;
        if (!api || !turnstileRef.current) {
          setError('人机验证加载失败 请检查网络后重试');
          return;
        }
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
            emit({ enabled: true, turnstileToken: token });
          },
          'expired-callback': () => emit({ enabled: true }),
          'error-callback': () => setError('人机验证加载失败 请重试'),
        });
      } catch {
        setError('人机验证加载失败 请刷新页面重试');
      }
    })();
    return () => {
      disposed = true;
      // 卸载或重建时移除旧 Turnstile 实例 避免弹窗反复打开后残留
      if (turnstileIdRef.current) {
        try {
          getTurnstile()?.remove(turnstileIdRef.current);
        } catch {
          /* 已移除 */
        }
        turnstileIdRef.current = '';
      }
    };
  }, [type, siteKey, emit, resetKey, reloadKey]);

  // 加载失败提示 + 重试按钮，三种形态共用
  const errorNode = error ? (
    <p className="flex flex-wrap items-center gap-2 text-xs text-red-500">
      <span>{error}</span>
      <button
        type="button"
        onClick={retry}
        className="inline-flex items-center gap-1 rounded border border-line bg-bg px-2 py-0.5 text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
      >
        <RefreshCw className="h-3 w-3" />
        重试
      </button>
    </p>
  ) : null;

  if (type === 'OFF') return null;
  // 首次签发就失败时 type 仍为空，这里也要把错误和重试显示出来
  if (type === null) {
    return errorNode ? <div className={`${className ?? ''}`}>{errorNode}</div> : null;
  }

  if (type === 'TURNSTILE') {
    return (
      <div className={`${className ?? ''} space-y-1`}>
        <div ref={turnstileRef} className="anim-fade-in min-h-[65px]" />
        {errorNode}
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
            emit({ enabled: true, code: e.target.value });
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
      {errorNode}
    </div>
  );
}
