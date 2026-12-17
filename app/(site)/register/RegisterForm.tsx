'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { CloudRain, Lock, User, Mail, AtSign, Smartphone, ShieldCheck } from 'lucide-react';

const inputCls =
  'w-full pl-10 pr-3 py-2.5 rounded border border-line bg-bg text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function RegisterForm({
  phoneRequired = false,
  smsEnabled = false,
}: {
  phoneRequired?: boolean;
  smsEnabled?: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    password: '',
    confirm: '',
    phone: '',
    phoneCode: '',
  });
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // 验证码倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  function set(key: keyof typeof form) {
    return (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });
  }

  async function sendCode() {
    setError('');
    setNotice('');
    if (!form.phone.trim()) {
      setError('请先填写手机号');
      return;
    }
    setSending(true);
    try {
      const res = await fetch('/api/auth/sms-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: form.phone }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || '验证码发送失败');
        return;
      }
      setCountdown(60);
      setNotice('验证码已发送 请查收短信');
    } catch {
      setError('验证码发送失败 请稍后重试');
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (form.password !== form.confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    if (phoneRequired && !form.phoneCode.trim()) {
      setError('请填写短信验证码');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: form.username,
          email: form.email,
          displayName: form.displayName || undefined,
          password: form.password,
          phone: form.phone.trim() || undefined,
          phoneCode: form.phoneCode.trim() || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || '注册失败 请稍后重试');
        setLoading(false);
        return;
      }

      // 注册成功自动登录
      await signIn('credentials', {
        username: form.username,
        password: form.password,
        redirect: false,
      });
      router.push('/');
      router.refresh();
    } catch {
      setError('注册失败 请稍后重试');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm anim-scale-in">
        <div className="rounded-lg border border-line bg-bg p-8 shadow-sm">
          <div className="text-center anim-fade-in-down">
            <CloudRain className="w-10 h-10 text-primary mx-auto" strokeWidth={1.5} />
            <h1 className="mt-3 text-xl font-bold">注册账号</h1>
            <p className="mt-1 text-sm text-fg-muted">加入本站 畅所欲言</p>
          </div>

          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <div className="relative">
              <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
              <input
                type="text"
                value={form.username}
                onChange={set('username')}
                placeholder="用户名（字母 数字 下划线）"
                required
                autoComplete="username"
                className={inputCls}
              />
            </div>
            <div className="relative">
              <AtSign className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
              <input
                type="text"
                value={form.displayName}
                onChange={set('displayName')}
                placeholder="昵称（选填 默认与用户名相同）"
                maxLength={30}
                className={inputCls}
              />
            </div>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
              <input
                type="email"
                value={form.email}
                onChange={set('email')}
                placeholder="邮箱"
                required
                autoComplete="email"
                className={inputCls}
              />
            </div>

            {smsEnabled && (
              <div className="space-y-3 anim-fade-in">
                <div className="relative">
                  <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={set('phone')}
                    placeholder={phoneRequired ? '手机号（必填）' : '手机号（选填）'}
                    required={phoneRequired}
                    autoComplete="tel"
                    className={inputCls}
                  />
                </div>
                {form.phone.trim() && (
                  <div className="flex gap-2 anim-fade-in">
                    <div className="relative flex-1">
                      <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                      <input
                        type="text"
                        value={form.phoneCode}
                        onChange={set('phoneCode')}
                        placeholder="短信验证码"
                        maxLength={6}
                        inputMode="numeric"
                        className={inputCls}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={sendCode}
                      disabled={sending || countdown > 0}
                      className="shrink-0 rounded border border-line px-3 py-2 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
                    >
                      {countdown > 0 ? `${countdown}s` : sending ? '发送中' : '发送验证码'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
              <input
                type="password"
                value={form.password}
                onChange={set('password')}
                placeholder="密码（至少 6 位）"
                required
                minLength={6}
                autoComplete="new-password"
                className={inputCls}
              />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
              <input
                type="password"
                value={form.confirm}
                onChange={set('confirm')}
                placeholder="确认密码"
                required
                minLength={6}
                autoComplete="new-password"
                className={inputCls}
              />
            </div>

            {notice && <p className="text-sm text-primary anim-fade-in">{notice}</p>}
            {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? '注册中...' : '注 册'}
            </button>
          </form>
        </div>
        <p className="mt-4 text-center text-sm text-fg-muted anim-fade-in" style={{ animationDelay: '0.2s' }}>
          已有账号？
          <Link href="/signin" className="text-primary hover:underline ml-1">
            去登录
          </Link>
        </p>
      </div>
    </div>
  );
}
