'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { signIn } from 'next-auth/react';
import { CloudRain, Lock, User, Mail, AtSign, Smartphone, ShieldCheck } from 'lucide-react';
import Modal from '@/components/admin/Modal';
import { useCaptchaGate } from '@/components/shared/CaptchaDialog';
import EmailDomainHint from '@/components/shared/EmailDomainHint';

const inputCls =
  'w-full pl-10 pr-3 py-2.5 rounded border border-line bg-bg text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function RegisterForm({
  allowRegister = false,
  redirect = '/',
  phoneRequired = false,
  smsEnabled = false,
  emailRequired = false,
  mailEnabled = false,
  agreement = null,
}: {
  allowRegister?: boolean;
  redirect?: string;
  phoneRequired?: boolean;
  smsEnabled?: boolean;
  emailRequired?: boolean;
  /** 邮件通道是否可用：必填邮箱但通道未配置时注册会被服务端拒绝 */
  mailEnabled?: boolean;
  agreement?: { title: string; content: string } | null;
}) {
  const signInHref =
    redirect && redirect !== '/' ? `/signin?redirect=${encodeURIComponent(redirect)}` : '/signin';
  const [form, setForm] = useState({
    username: '',
    email: '',
    displayName: '',
    password: '',
    confirm: '',
    phone: '',
    phoneCode: '',
    emailCode: '',
  });
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [emailSending, setEmailSending] = useState(false);
  const [emailCountdown, setEmailCountdown] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [agreementOpen, setAgreementOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // 人机验证改为点击按钮时弹窗完成
  const captchaGate = useCaptchaGate('register');

  // 验证码倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  // 邮箱验证码倒计时
  useEffect(() => {
    if (emailCountdown <= 0) return;
    const timer = setTimeout(() => setEmailCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [emailCountdown]);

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
    await captchaGate.request(async (captcha) => {
      setSending(true);
      try {
        const res = await fetch('/api/auth/sms-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: form.phone,
            captchaCode: captcha.code || '',
            captchaTurnstileToken: captcha.turnstileToken || '',
          }),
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
    }, '确认发送');
  }

  async function sendEmailCode() {
    setError('');
    setNotice('');
    const target = form.email.trim();
    if (!target) {
      setError('请先填写邮箱');
      return;
    }
    await captchaGate.request(async (captcha) => {
      setEmailSending(true);
      try {
        const res = await fetch('/api/auth/email-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: target,
            purpose: 'register',
            captchaCode: captcha.code || '',
            captchaTurnstileToken: captcha.turnstileToken || '',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || '验证码发送失败');
          return;
        }
        setEmailCountdown(60);
        setNotice('邮箱验证码已发送 请查收邮件');
      } catch {
        setError('验证码发送失败 请稍后重试');
      } finally {
        setEmailSending(false);
      }
    }, '确认发送');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (form.password !== form.confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    if (emailRequired && mailEnabled && !form.emailCode.trim()) {
      setError('请填写邮箱验证码');
      return;
    }
    if (phoneRequired && smsEnabled && !form.phoneCode.trim()) {
      setError('请填写短信验证码');
      return;
    }
    if (agreement && !agreed) {
      setError(`请先阅读并同意《${agreement.title}》`);
      return;
    }

    await captchaGate.request(async (captcha) => {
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
            emailCode: form.emailCode.trim() || undefined,
            agreed: agreement ? agreed : undefined,
            captchaCode: captcha.code || '',
            captchaTurnstileToken: captcha.turnstileToken || '',
          }),
        });
        const data = await res.json();

        if (!res.ok) {
          setError(data.error || '注册失败 请稍后重试');
          setLoading(false);
          return;
        }

        // 注册成功自动登录并回到来路页面（没有来路时回首页）
        await signIn('credentials', {
          username: form.username,
          password: form.password,
          redirect: false,
        });
        window.location.href = redirect || '/';
      } catch {
        setError('注册失败 请稍后重试');
        setLoading(false);
      }
    }, '确认注册');
  }

  // 开放注册关闭时显示提示卡片
  if (!allowRegister) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-8 bg-bg-secondary">
        <div className="w-full max-w-sm anim-scale-in">
          <div className="rounded-lg border border-line bg-bg p-8 shadow-sm text-center">
            <CloudRain className="w-10 h-10 text-primary mx-auto anim-fade-in-down" strokeWidth={1.5} />
            <h1 className="mt-3 text-xl font-bold anim-fade-in">注册已关闭</h1>
            <p className="mt-2 text-sm text-fg-muted anim-fade-in">当前站点暂未开放注册 请稍后再试</p>
            <Link
              href={signInHref}
              className="mt-6 inline-flex w-full items-center justify-center rounded bg-primary py-2.5 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98]"
            >
              去登录
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 bg-bg-secondary">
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
                placeholder="用户名（3-20 位 支持中文）"
                required
                minLength={3}
                maxLength={20}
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
                placeholder={emailRequired ? '邮箱（必填 需验证）' : '邮箱'}
                required
                autoComplete="email"
                className={`${inputCls} pr-9`}
              />
              {/* 悬停查看当前允许注册的邮箱域名 */}
              <EmailDomainHint className="absolute right-3 top-1/2 -translate-y-1/2" />
            </div>

            {emailRequired && !mailEnabled && (
              <p className="text-xs leading-relaxed text-red-500 anim-fade-in">
                站点尚未配置邮件通道 当前无法完成邮箱验证 请联系管理员
              </p>
            )}

            {emailRequired && mailEnabled && (
              <div className="flex gap-2 anim-fade-in">
                <div className="relative flex-1">
                  <ShieldCheck className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                  <input
                    type="text"
                    value={form.emailCode}
                    onChange={set('emailCode')}
                    placeholder="邮箱验证码"
                    maxLength={6}
                    inputMode="numeric"
                    required
                    className={inputCls}
                  />
                </div>
                <button
                  type="button"
                  onClick={sendEmailCode}
                  disabled={emailSending || emailCountdown > 0}
                  className="shrink-0 rounded border border-line px-3 py-2 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
                >
                  {emailCountdown > 0 ? `${emailCountdown}s` : emailSending ? '发送中' : '发送验证码'}
                </button>
              </div>
            )}

            {phoneRequired && !smsEnabled && (
              <p className="text-xs leading-relaxed text-red-500 anim-fade-in">
                站点尚未配置短信通道 当前无法完成手机验证 请联系管理员
              </p>
            )}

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

            {agreement && (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted anim-fade-in">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 accent-primary"
                />
                <span className="leading-none">
                  我已阅读并同意
                  <button
                    type="button"
                    onClick={() => setAgreementOpen(true)}
                    className="mx-0.5 text-primary hover:underline"
                  >
                    《{agreement.title}》
                  </button>
                </span>
              </label>
            )}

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
          <p
            className="mt-6 border-t border-line pt-4 text-center text-sm text-fg-muted anim-fade-in"
            style={{ animationDelay: '0.2s' }}
          >
            已有账号？
            <Link href={signInHref} className="text-primary hover:underline ml-1">
              去登录
            </Link>
          </p>
        </div>
      </div>

      {agreement && (
        <Modal
          open={agreementOpen}
          onClose={() => setAgreementOpen(false)}
          title={agreement.title}
          footer={
            <button
              type="button"
              onClick={() => {
                setAgreed(true);
                setAgreementOpen(false);
              }}
              className="w-full rounded bg-primary py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98]"
            >
              我已阅读并同意
            </button>
          }
        >
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-fg-muted">
            {agreement.content || '暂无协议内容'}
          </div>
        </Modal>
      )}

      {captchaGate.dialog}
    </div>
  );
}
