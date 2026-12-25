'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2, Mail, ShieldCheck, Smartphone } from 'lucide-react';

const inputCls =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

const btnPrimary =
  'inline-flex items-center justify-center gap-2 rounded bg-primary px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';

const btnCode =
  'shrink-0 whitespace-nowrap rounded border border-line px-3 py-2 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60';

export default function VerifyForm({
  email,
  phone,
  needEmail,
  needPhone,
}: {
  email: string;
  phone: string | null;
  needEmail: boolean;
  needPhone: boolean;
}) {
  const router = useRouter();
  const [emailDone, setEmailDone] = useState(!needEmail);
  const [phoneDone, setPhoneDone] = useState(!needPhone);

  const [emailCode, setEmailCode] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailCountdown, setEmailCountdown] = useState(0);
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [phoneInput, setPhoneInput] = useState(phone || '');
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneSending, setPhoneSending] = useState(false);
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [phoneCountdown, setPhoneCountdown] = useState(0);
  const [phoneMsg, setPhoneMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (emailCountdown <= 0) return;
    const timer = setTimeout(() => setEmailCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [emailCountdown]);

  useEffect(() => {
    if (phoneCountdown <= 0) return;
    const timer = setTimeout(() => setPhoneCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [phoneCountdown]);

  const allDone = emailDone && phoneDone;

  async function sendEmailCode() {
    setEmailMsg(null);
    setEmailSending(true);
    try {
      const res = await fetch('/api/profile/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '验证码发送失败');
      setEmailCountdown(60);
      setEmailMsg({ ok: true, text: '验证码已发送 请查收邮件' });
    } catch (err) {
      setEmailMsg({ ok: false, text: err instanceof Error ? err.message : '验证码发送失败' });
    }
    setEmailSending(false);
  }

  async function verifyEmail() {
    if (!emailCode.trim()) {
      setEmailMsg({ ok: false, text: '请填写邮箱验证码' });
      return;
    }
    setEmailMsg(null);
    setEmailSaving(true);
    try {
      const res = await fetch('/api/profile/email', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: emailCode.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '验证失败');
      setEmailDone(true);
      setEmailMsg({ ok: true, text: '邮箱验证成功' });
    } catch (err) {
      setEmailMsg({ ok: false, text: err instanceof Error ? err.message : '验证失败' });
    }
    setEmailSaving(false);
  }

  async function sendPhoneCode() {
    const target = phoneInput.trim();
    if (!target) {
      setPhoneMsg({ ok: false, text: '请先填写手机号' });
      return;
    }
    setPhoneMsg(null);
    setPhoneSending(true);
    try {
      const res = await fetch('/api/profile/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: target }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '验证码发送失败');
      setPhoneCountdown(60);
      setPhoneMsg({ ok: true, text: '验证码已发送 请查收短信' });
    } catch (err) {
      setPhoneMsg({ ok: false, text: err instanceof Error ? err.message : '验证码发送失败' });
    }
    setPhoneSending(false);
  }

  async function verifyPhone() {
    const target = phoneInput.trim();
    if (!target) {
      setPhoneMsg({ ok: false, text: '请先填写手机号' });
      return;
    }
    if (!phoneCode.trim()) {
      setPhoneMsg({ ok: false, text: '请填写短信验证码' });
      return;
    }
    setPhoneMsg(null);
    setPhoneSaving(true);
    try {
      const res = await fetch('/api/profile/phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: target, code: phoneCode.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '验证失败');
      setPhoneDone(true);
      setPhoneMsg({ ok: true, text: '手机号验证成功' });
    } catch (err) {
      setPhoneMsg({ ok: false, text: err instanceof Error ? err.message : '验证失败' });
    }
    setPhoneSaving(false);
  }

  if (allDone) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md anim-scale-in">
          <div className="rounded-lg border border-line bg-bg p-8 text-center shadow-sm">
            <CheckCircle2 className="mx-auto h-10 w-10 text-primary anim-fade-in-down" strokeWidth={1.5} />
            <h1 className="mt-3 text-xl font-bold anim-fade-in">验证完成</h1>
            <p className="mt-2 text-sm text-fg-muted anim-fade-in">账号已解除限制 可以正常使用全部功能</p>
            <button
              type="button"
              onClick={() => {
                router.push('/');
                router.refresh();
              }}
              className={`${btnPrimary} mt-6 w-full`}
            >
              继续访问
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-8">
      <div className="w-full max-w-md anim-scale-in">
        <div className="rounded-lg border border-line bg-bg p-8 shadow-sm">
          <div className="text-center anim-fade-in-down">
            <ShieldCheck className="mx-auto h-10 w-10 text-primary" strokeWidth={1.5} />
            <h1 className="mt-3 text-xl font-bold">完成账号验证</h1>
            <p className="mt-1 text-sm text-fg-muted">完成以下验证后即可解除账号限制</p>
          </div>

          <div className="mt-6 space-y-5">
            {needEmail && !emailDone && (
              <section className="anim-fade-in-up rounded-lg border border-line bg-bg-secondary/40 p-4">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Mail className="h-4 w-4 text-primary" />
                  邮箱验证
                </h2>
                <p className="mt-1 text-xs text-fg-muted">当前邮箱 {email}</p>
                <div className="mt-3 flex gap-2">
                  <input
                    value={emailCode}
                    onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6 位邮箱验证码"
                    inputMode="numeric"
                    maxLength={6}
                    className={inputCls}
                  />
                  <button
                    type="button"
                    onClick={sendEmailCode}
                    disabled={emailSending || emailCountdown > 0}
                    className={btnCode}
                  >
                    {emailCountdown > 0 ? `${emailCountdown}s` : emailSending ? '发送中' : '发送验证码'}
                  </button>
                </div>
                {emailMsg && (
                  <p className={`mt-2 text-xs anim-fade-in ${emailMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                    {emailMsg.text}
                  </p>
                )}
                <button
                  type="button"
                  onClick={verifyEmail}
                  disabled={emailSaving}
                  className={`${btnPrimary} mt-3 w-full`}
                >
                  {emailSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                  验证邮箱
                </button>
              </section>
            )}

            {needPhone && !phoneDone && (
              <section
                className="anim-fade-in-up rounded-lg border border-line bg-bg-secondary/40 p-4"
                style={{ animationDelay: '0.05s' }}
              >
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Smartphone className="h-4 w-4 text-primary" />
                  手机号验证
                </h2>
                <p className="mt-1 text-xs text-fg-muted">
                  {phone ? `当前手机号 ${phone}` : '绑定并验证手机号'}
                </p>
                <div className="mt-3 space-y-2">
                  <input
                    type="tel"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="手机号 如 13800138000"
                    className={inputCls}
                  />
                  <div className="flex gap-2">
                    <input
                      value={phoneCode}
                      onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6 位短信验证码"
                      inputMode="numeric"
                      maxLength={6}
                      className={inputCls}
                    />
                    <button
                      type="button"
                      onClick={sendPhoneCode}
                      disabled={phoneSending || phoneCountdown > 0}
                      className={btnCode}
                    >
                      {phoneCountdown > 0 ? `${phoneCountdown}s` : phoneSending ? '发送中' : '发送验证码'}
                    </button>
                  </div>
                </div>
                {phoneMsg && (
                  <p className={`mt-2 text-xs anim-fade-in ${phoneMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                    {phoneMsg.text}
                  </p>
                )}
                <button
                  type="button"
                  onClick={verifyPhone}
                  disabled={phoneSaving}
                  className={`${btnPrimary} mt-3 w-full`}
                >
                  {phoneSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                  验证手机号
                </button>
              </section>
            )}

            {emailDone && needEmail && (
              <p className="flex items-center gap-2 text-xs text-primary anim-fade-in">
                <CheckCircle2 className="h-4 w-4" />
                邮箱已完成验证
              </p>
            )}
            {phoneDone && needPhone && (
              <p className="flex items-center gap-2 text-xs text-primary anim-fade-in">
                <CheckCircle2 className="h-4 w-4" />
                手机号已完成验证
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
