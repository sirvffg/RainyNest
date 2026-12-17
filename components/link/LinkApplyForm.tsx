'use client';

// components/link/LinkApplyForm.tsx — 前台友链申请表单（图形验证码 + 联系方式邮箱/短信验证 + 服务端限流）
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Mail, RefreshCw, Send, ShieldCheck, Smartphone } from 'lucide-react';

/** 联系方式验证方式：none 不验证 | email 邮箱验证码 | sms 短信验证码 */
export type ApplyContactVerify = 'none' | 'email' | 'sms';

interface Props {
  /** 站点是否开放申请 */
  enabled: boolean;
  /** 各字段规则由后台「友链 → 申请」设置决定 */
  fields: LinkApplyFields;
  /** 联系方式验证方式 */
  verify: ApplyContactVerify;
}

export type ApplyFieldMode = 'hidden' | 'optional' | 'required';

export interface LinkApplyFields {
  logo: ApplyFieldMode;
  email: ApplyFieldMode;
  phone: ApplyFieldMode;
  description: ApplyFieldMode;
  feed: ApplyFieldMode;
}

export const DEFAULT_APPLY_FIELDS: LinkApplyFields = {
  logo: 'optional',
  email: 'optional',
  phone: 'hidden',
  description: 'optional',
  feed: 'hidden',
};

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

const labelText = (text: string, mode: ApplyFieldMode) =>
  mode === 'required' ? `${text} *` : text;

export default function LinkApplyForm({ enabled, fields, verify }: Props) {
  const [form, setForm] = useState({
    name: '',
    url: '',
    logo: '',
    description: '',
    email: '',
    phone: '',
    feed: '',
    captcha: '',
    emailCode: '',
    smsCode: '',
  });
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [loadingCaptcha, setLoadingCaptcha] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [codeSent, setCodeSent] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [done, setDone] = useState(false);

  // 发送验证码后的 60 秒冷却
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  // 按验证方式调用对应接口：邮箱验证码 / 短信验证码
  async function sendContactCode() {
    if (sendingCode || cooldown > 0) return;
    const isSms = verify === 'sms';
    const value = isSms ? form.phone.trim() : form.email.trim();
    if (!value) {
      setMessage({ type: 'error', text: isSms ? '请先填写手机号' : '请先填写联系邮箱' });
      return;
    }
    setSendingCode(true);
    setMessage(null);
    try {
      const res = await fetch(
        isSms ? '/api/links/applications/sms-code' : '/api/links/applications/email-code',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(isSms ? { phone: value } : { email: value }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '验证码发送失败');
      setCodeSent(true);
      setCooldown(60);
      setMessage({ type: 'ok', text: isSms ? '验证码已发送 请查收短信' : '验证码已发送 请查收邮箱' });
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setSendingCode(false);
  }

  const refreshCaptcha = useCallback(async () => {
    setLoadingCaptcha(true);
    try {
      const res = await fetch('/api/links/applications/captcha', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '验证码加载失败');
      setCaptcha(data.svg);
    } catch (err) {
      setCaptcha(null);
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setLoadingCaptcha(false);
  }, []);

  useEffect(() => {
    if (enabled) refreshCaptcha();
  }, [enabled, refreshCaptcha]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/links/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          url: form.url,
          logo: fields.logo === 'hidden' ? null : form.logo,
          email: fields.email === 'hidden' && verify !== 'email' ? null : form.email,
          phone: fields.phone === 'hidden' && verify !== 'sms' ? null : form.phone,
          description: fields.description === 'hidden' ? null : form.description,
          feedUrls: fields.feed !== 'hidden' && form.feed.trim() ? [form.feed.trim()] : undefined,
          captcha: form.captcha,
          emailCode: verify === 'email' ? form.emailCode.trim() : undefined,
          smsCode: verify === 'sms' ? form.smsCode.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交失败');
      setDone(true);
      setForm({
        name: '',
        url: '',
        logo: '',
        description: '',
        email: '',
        phone: '',
        feed: '',
        captcha: '',
        emailCode: '',
        smsCode: '',
      });
      setCodeSent(false);
      setCooldown(0);
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
      refreshCaptcha();
    }
    setSubmitting(false);
  }

  if (!enabled) return null;

  if (done) {
    return (
      <section className="anim-fade-in-up mt-10 rounded-lg border border-line bg-bg p-6 text-center">
        <CheckCircle2 className="mx-auto h-8 w-8 text-primary" strokeWidth={1.5} />
        <p className="mt-3 text-sm">申请已提交 审核通过后会出现在友链里</p>
      </section>
    );
  }

  const showEmail = fields.email !== 'hidden' || verify === 'email';
  const showPhone = fields.phone !== 'hidden' || verify === 'sms';
  const codeInput = (
    <div className="anim-fade-in-up flex items-center gap-2">
      <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
      <input
        value={verify === 'sms' ? form.smsCode : form.emailCode}
        onChange={(e) =>
          setForm((f) =>
            verify === 'sms' ? { ...f, smsCode: e.target.value } : { ...f, emailCode: e.target.value }
          )
        }
        placeholder={verify === 'sms' ? '短信验证码 *' : '邮箱验证码 *'}
        className={inputClass}
        maxLength={10}
        inputMode="numeric"
      />
    </div>
  );

  return (
    <section className="anim-fade-in-up mt-10 rounded-lg border border-line bg-bg p-5 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Send className="h-4 w-4 text-primary" />
        申请友链
      </h2>
      <p className="mt-1 text-sm text-fg-muted">先添加本站为友链，再在这里提交 审核通过后展示</p>

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <input
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="站点名称 *"
          className={inputClass}
          maxLength={100}
        />
        <input
          value={form.url}
          onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
          placeholder="站点地址 如 example.com *"
          className={inputClass}
        />
        {fields.logo !== 'hidden' && (
          <input
            value={form.logo}
            onChange={(e) => setForm((f) => ({ ...f, logo: e.target.value }))}
            placeholder={labelText('站点图标 URL', fields.logo)}
            className={inputClass}
            maxLength={2048}
          />
        )}
        {showEmail && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder={labelText(
                  verify === 'email' ? '联系邮箱 用于接收验证码' : '联系邮箱',
                  verify === 'email' ? 'required' : fields.email
                )}
                type="email"
                className={inputClass}
                maxLength={200}
              />
              {verify === 'email' && (
                <button
                  type="button"
                  onClick={sendContactCode}
                  disabled={sendingCode || cooldown > 0}
                  className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded border border-line bg-bg px-3 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sendingCode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  {cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                </button>
              )}
            </div>
            {verify === 'email' && codeSent && codeInput}
          </div>
        )}
        {showPhone && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <input
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder={labelText(
                  verify === 'sms' ? '手机号 用于接收验证码' : '手机号',
                  verify === 'sms' ? 'required' : fields.phone
                )}
                type="tel"
                className={inputClass}
                maxLength={20}
              />
              {verify === 'sms' && (
                <button
                  type="button"
                  onClick={sendContactCode}
                  disabled={sendingCode || cooldown > 0}
                  className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded border border-line bg-bg px-3 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sendingCode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Smartphone className="h-3.5 w-3.5" />
                  )}
                  {cooldown > 0 ? `${cooldown}s` : '获取验证码'}
                </button>
              )}
            </div>
            {verify === 'sms' && codeSent && codeInput}
          </div>
        )}
        {fields.feed !== 'hidden' && (
          <input
            value={form.feed}
            onChange={(e) => setForm((f) => ({ ...f, feed: e.target.value }))}
            placeholder={labelText('订阅地址 如 example.com/feed', fields.feed)}
            className={inputClass}
            maxLength={2048}
          />
        )}
        <div className="flex items-center gap-2">
          <input
            value={form.captcha}
            onChange={(e) => setForm((f) => ({ ...f, captcha: e.target.value }))}
            placeholder="验证码 *"
            className={inputClass}
            maxLength={20}
          />
          <button
            type="button"
            onClick={refreshCaptcha}
            title="换一张"
            className="relative flex h-[38px] w-[104px] shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-bg-secondary transition-all duration-200 hover:border-primary/40 active:scale-95"
          >
            {captcha && !loadingCaptcha ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={captcha} alt="验证码" className="h-full w-full object-cover" />
            ) : (
              <RefreshCw className={`h-4 w-4 text-fg-muted ${loadingCaptcha ? 'animate-spin' : ''}`} />
            )}
          </button>
        </div>
        {fields.description !== 'hidden' && (
          <textarea
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            placeholder={labelText('一句话介绍你的站点', fields.description)}
            rows={2}
            maxLength={500}
            className={`${inputClass} resize-none sm:col-span-2`}
          />
        )}
        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3">
          {message ? (
            <span className={`text-xs ${message.type === 'ok' ? 'text-primary' : 'text-red-500'}`}>
              {message.text}
            </span>
          ) : (
            <span className="text-xs text-fg-muted">同一站点只需申请一次</span>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            提交申请
          </button>
        </div>
      </form>
    </section>
  );
}
