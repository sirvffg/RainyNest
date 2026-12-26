'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import {
  AlertCircle,
  ArrowLeft,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { safeRedirectPath } from '@/lib/safe-redirect';

type TwoFactorMethod = 'authenticator' | 'email' | 'sms';

export default function SocialBridgeClient({
  mailEnabled = false,
  smsEnabled = false,
}: {
  mailEnabled?: boolean;
  smsEnabled?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const startedRef = useRef(false);
  const ticket = searchParams.get('ticket') || '';
  const callbackUrl = safeRedirectPath(searchParams.get('callbackUrl'));
  const rememberFlag = searchParams.get('remember') === '0' ? '0' : '1';

  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [needTwoFactor, setNeedTwoFactor] = useState(false);
  const [twoFactorMethod, setTwoFactorMethod] = useState<TwoFactorMethod>('email');
  const [twoFactorHasAuthenticator, setTwoFactorHasAuthenticator] = useState(false);
  const [notice, setNotice] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = useCallback(
    async (opts?: { code?: string; method?: TwoFactorMethod }) => {
      if (!ticket) {
        setFailed(true);
        return;
      }
      setSubmitting(true);
      setError('');
      try {
        const res = await signIn('social-bridge', {
          ticket,
          remember: rememberFlag,
          ...(opts?.code !== undefined ? { twoFactorCode: opts.code } : {}),
          ...(opts?.method ? { twoFactorMethod: opts.method } : {}),
          redirect: false,
          callbackUrl,
        });
        if (res?.ok) {
          // 登录成功后回到来源页面（没有来源时回首页）
          window.location.href = res.url || callbackUrl;
          return;
        }
        const err = res?.code || '';
        if (
          err === 'TWO_FACTOR_REQUIRED' ||
          err === 'TWO_FACTOR_SMS_REQUIRED' ||
          err === 'TWO_FACTOR_AUTHENTICATOR_REQUIRED'
        ) {
          setNeedTwoFactor(true);
          setTwoFactorCode('');
          if (err === 'TWO_FACTOR_AUTHENTICATOR_REQUIRED') {
            setTwoFactorHasAuthenticator(true);
            setTwoFactorMethod('authenticator');
            setNotice('请输入 Authenticator 验证器中的 6 位验证码');
          } else if (err === 'TWO_FACTOR_SMS_REQUIRED') {
            setTwoFactorMethod('sms');
            setNotice('验证码已发送 请查收手机短信');
          } else {
            setTwoFactorMethod('email');
            setNotice('验证码已发送 请查收邮箱');
          }
          setError('');
        } else if (err === 'TWO_FACTOR_INVALID') {
          setNeedTwoFactor(true);
          setError('验证码错误或已过期');
        } else if (err === 'TOO_MANY_ATTEMPTS') {
          setError('尝试过于频繁 请稍后再试');
        } else {
          setFailed(true);
        }
      } catch {
        setFailed(true);
      } finally {
        setSubmitting(false);
      }
    },
    [ticket, callbackUrl, rememberFlag]
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void submit();
  }, [submit]);

  function switchTwoFactorMethod(next: TwoFactorMethod) {
    setTwoFactorMethod(next);
    setTwoFactorCode('');
    setError('');
    setNotice(
      next === 'authenticator'
        ? '请输入 Authenticator 验证器中的 6 位验证码'
        : next === 'email'
          ? '点击发送验证码 验证码将发送到账号绑定的邮箱'
          : '点击发送验证码 验证码将发送到账号绑定的手机'
    );
  }

  const twoFactorMethods: Array<{ key: TwoFactorMethod; label: string }> = [];
  if (twoFactorHasAuthenticator) twoFactorMethods.push({ key: 'authenticator', label: '验证器' });
  if (mailEnabled) twoFactorMethods.push({ key: 'email', label: '邮箱验证码' });
  if (smsEnabled) twoFactorMethods.push({ key: 'sms', label: '短信验证码' });

  const signInHref =
    callbackUrl !== '/' ? `/signin?redirect=${encodeURIComponent(callbackUrl)}` : '/signin';

  return (
    <div className="anim-fade-in-up flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-bg p-7 text-center shadow-sm">
        {failed ? (
          <>
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-500">
              <AlertCircle className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-base font-semibold">第三方登录未完成</h1>
            <p className="mt-2 text-xs leading-relaxed text-fg-muted">
              该第三方账号尚未绑定本地账号或状态不可用 请先使用本地账号登录后在个人中心绑定对应身份 或联系管理员
            </p>
            <Link
              href={signInHref}
              className="liquid-btn liquid-btn-sm mt-5 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="h-4 w-4" />
              返回登录
            </Link>
          </>
        ) : needTwoFactor ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (submitting) return;
              void submit({ code: twoFactorCode.trim(), method: twoFactorMethod });
            }}
            className="text-left"
          >
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <KeyRound className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-center text-base font-semibold">请完成登录二次验证</h1>
            <p className="mt-2 text-center text-xs leading-relaxed text-fg-muted">
              {notice || '请选择验证方式并输入 6 位验证码'}
            </p>
            {twoFactorMethods.length > 1 && (
              <div
                className={`mt-4 grid gap-1 rounded-lg bg-bg-secondary p-1 ${
                  twoFactorMethods.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
                }`}
              >
                {twoFactorMethods.map((item) => {
                  const Icon =
                    item.key === 'authenticator' ? KeyRound : item.key === 'email' ? Mail : Smartphone;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => switchTwoFactorMethod(item.key)}
                      className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium transition-all duration-200 ${
                        twoFactorMethod === item.key
                          ? 'bg-bg text-primary shadow-sm'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="relative mt-4">
              <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
              <input
                type="text"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={twoFactorMethod === 'authenticator' ? '6 位验证器动态码' : '6 位验证码'}
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                required
                className={`w-full rounded border border-line bg-bg py-2.5 pl-10 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20 ${
                  twoFactorMethod === 'authenticator' ? 'pr-3' : 'pr-28'
                }`}
              />
              {twoFactorMethod !== 'authenticator' && (
                <button
                  type="button"
                  onClick={() => {
                    if (submitting) return;
                    void submit({ code: '', method: twoFactorMethod });
                  }}
                  disabled={submitting}
                  className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded border border-line px-2.5 py-1 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : '发送验证码'}
                </button>
              )}
            </div>
            {error && <p className="mt-2 text-sm text-red-500 anim-fade-in">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="mt-4 w-full rounded bg-primary py-2.5 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60"
            >
              {submitting ? '验证中...' : '验证并登录'}
            </button>
            <Link
              href={signInHref}
              className="mt-3 flex w-full items-center justify-center gap-1 text-xs text-fg-muted transition-colors hover:text-fg"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回登录
            </Link>
          </form>
        ) : (
          <>
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ShieldCheck className="h-6 w-6" />
            </span>
            <h1 className="mt-4 flex items-center justify-center gap-2 text-base font-semibold">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              正在完成登录
            </h1>
            <p className="mt-2 text-xs text-fg-muted">正在校验第三方身份并建立会话 请稍候</p>
            {error && <p className="mt-3 text-xs text-red-500 anim-fade-in">{error}</p>}
            {error && (
              <button
                type="button"
                onClick={() => router.refresh()}
                className="mt-3 text-xs text-primary hover:underline"
              >
                重试
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
