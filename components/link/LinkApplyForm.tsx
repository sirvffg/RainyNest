'use client';

// components/link/LinkApplyForm.tsx — 前台友链申请表单（通用人机验证 + 联系方式邮箱/短信验证 + 服务端限流）
import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { CaptchaPayload } from '@/components/shared/CaptchaField';
import { useCaptchaGate } from '@/components/shared/CaptchaDialog';
import EmailDomainHint from '@/components/shared/EmailDomainHint';

/** 联系方式验证方式：none 不验证 | email 邮箱验证码 | sms 短信验证码 */
export type ApplyContactVerify = 'none' | 'email' | 'sms';

interface Props {
  /** 站点是否开放申请 */
  enabled: boolean;
  /** 各字段规则由后台「友链 → 申请」设置决定 */
  fields: LinkApplyFields;
  /** 联系方式验证方式 */
  verify: ApplyContactVerify;
  /** 是否要求先登录才能申请 */
  requireLogin?: boolean;
  /** 申请需要验证联系方式：开启后登录用户也要填写并验证联系方式 */
  requireContact?: boolean;
  /** 已登录用户信息：邮箱 / 手机号自动带出；已验证过的联系方式免验证码，未验证的才需要验证 */
  viewer?: {
    email: string;
    phone: string;
    /** 账号邮箱是否已在后台验证过（user.emailVerified 非空） */
    emailVerified?: boolean;
    /** 账号手机号是否已验证 */
    phoneVerified?: boolean;
  } | null;
  /** 申请条款（已渲染为 HTML，支持 Markdown 与 HTML）：填写后表单先被条款覆盖，看完并同意才显示表单 */
  terms?: string | null;
  /** 嵌入式渲染：去掉外层卡片边框与标题 供弹窗卡片内复用 */
  embedded?: boolean;
}

export type ApplyFieldMode = 'hidden' | 'optional' | 'required';

export interface LinkApplyFields {
  url: ApplyFieldMode;
  /** 友链页面（申请人放置本站链接的页面），审核通过后写入反链检测页 */
  backlink: ApplyFieldMode;
  logo: ApplyFieldMode;
  email: ApplyFieldMode;
  phone: ApplyFieldMode;
  description: ApplyFieldMode;
  feed: ApplyFieldMode;
}

export const DEFAULT_APPLY_FIELDS: LinkApplyFields = {
  url: 'required',
  backlink: 'optional',
  logo: 'optional',
  email: 'optional',
  phone: 'hidden',
  description: 'optional',
  feed: 'hidden',
};

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function LinkApplyForm({
  enabled,
  fields,
  verify,
  requireLogin = false,
  requireContact = false,
  viewer = null,
  terms = null,
  embedded = false,
}: Props) {
  // 登录用户身份已在服务端确认：联系方式直接取账号的，账号里该邮箱 / 手机号已验证过就不再要验证码；
  // 只有后台显示该邮箱（或手机号）未验证时，才需要补一次验证
  const emailVerified = Boolean(viewer?.emailVerified);
  const phoneVerified = Boolean(viewer?.phoneVerified);
  const contactVerified = !viewer
    ? false
    : !requireContact || verify === 'none'
      ? true
      : verify === 'sms'
        ? phoneVerified
        : emailVerified;
  const loginTrusted = Boolean(viewer) && contactVerified;
  const effectiveVerify: ApplyContactVerify = loginTrusted ? 'none' : verify;
  // 登录用户该联系方式尚未验证：不显示联系方式输入框，只给获取验证码 + 填写验证码
  const contactNeedsVerify = Boolean(viewer) && requireContact && verify !== 'none' && !contactVerified;
  const [form, setForm] = useState({
    name: '',
    url: '',
    backlink: '',
    logo: '',
    description: '',
    email: viewer?.email ?? '',
    phone: viewer?.phone ?? '',
    feed: '',
    emailCode: '',
    smsCode: '',
  });
  // 人机验证：与登录一致 点击提交时才探测并弹窗 确认后继续原动作
  const { request: requestCaptcha, dialog: captchaDialog } = useCaptchaGate('link-apply');
  const captchaRef = useRef<CaptchaPayload>({ enabled: false });
  const [submitting, setSubmitting] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [codeSent, setCodeSent] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [done, setDone] = useState(false);
  // 申请条款：看完并同意后才显示表单；须知卡片默认展开，可收起
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [termsOpen, setTermsOpen] = useState(true);
  const termsText = terms?.trim() || '';
  // 开启联系方式验证时，点提交先弹框完成验证再发送
  const [verifyOpen, setVerifyOpen] = useState(false);

  // 发送验证码后的 60 秒冷却
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((v) => v - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  // 按验证方式调用对应接口：邮箱验证码 / 短信验证码
  async function sendContactCode() {
    if (sendingCode || cooldown > 0) return;
    const isSms = effectiveVerify === 'sms';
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const invalid = validateBasics();
    if (invalid) {
      setMessage({ type: 'error', text: invalid });
      return;
    }
    // 人机验证像登录一样：点提交时才弹出验证弹窗 确认后继续
    await requestCaptcha(async (payload) => {
      captchaRef.current = payload;
      // 开启了联系方式验证：先弹框完成验证，确认后再发送申请
      if (effectiveVerify !== 'none' && !currentCode()) {
        setMessage(null);
        setVerifyOpen(true);
        if (!codeSent && cooldown <= 0) void sendContactCode();
        return;
      }
      await submitApplication(payload);
    }, '提交申请');
  }

  // 联系方式是短信还是邮箱：取出当前填写的验证码
  function currentCode(): string {
    return effectiveVerify === 'sms' ? form.smsCode.trim() : form.emailCode.trim();
  }

  // 前端基础校验，避免未填必填项就弹验证框
  function validateBasics(): string | null {
    if (!form.name.trim()) return '请填写站点名称';
    if (fields.url === 'required' && !form.url.trim()) return '请填写站点地址';
    if (fields.backlink === 'required' && !form.backlink.trim()) return '请填写友链页面地址';
    if (effectiveVerify === 'email' && !form.email.trim()) return '请填写联系邮箱';
    if (effectiveVerify === 'sms' && !form.phone.trim()) return '请填写手机号';
    if (requireContact && effectiveVerify === 'none' && !form.email.trim() && !form.phone.trim()) {
      return '请填写联系邮箱或手机号';
    }
    return null;
  }

  async function submitApplication(payload: CaptchaPayload = captchaRef.current) {
    if (submitting) return;
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/links/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          url: fields.url === 'hidden' ? '' : form.url,
          backlinkUrl: fields.backlink === 'hidden' ? '' : form.backlink,
          logo: fields.logo === 'hidden' ? null : form.logo,
          email:
            fields.email === 'hidden' && effectiveVerify !== 'email' && !requireContact ? null : form.email,
          phone:
            fields.phone === 'hidden' && effectiveVerify !== 'sms' && !requireContact ? null : form.phone,
          description: fields.description === 'hidden' ? null : form.description,
          feedUrls: fields.feed !== 'hidden' && form.feed.trim() ? [form.feed.trim()] : undefined,
          captcha: payload.code,
          turnstileToken: payload.turnstileToken,
          emailCode: effectiveVerify === 'email' ? form.emailCode.trim() : undefined,
          smsCode: effectiveVerify === 'sms' ? form.smsCode.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '提交失败');
      setDone(true);
      setVerifyOpen(false);
      setForm({
        name: '',
        url: '',
        backlink: '',
        logo: '',
        description: '',
        email: viewer?.email ?? '',
        phone: viewer?.phone ?? '',
        feed: '',
        emailCode: '',
        smsCode: '',
      });
      setCodeSent(false);
      setCooldown(0);
    } catch (err) {
      const text = (err as Error).message;
      setMessage({ type: 'error', text });
      // 人机验证失败或 Turnstile token 已被消费：清空旧凭证 下次点提交重新弹验证弹窗
      if (/验证码|人机验证/.test(text) || payload.turnstileToken) {
        captchaRef.current = { enabled: false };
        setVerifyOpen(false);
      }
    }
    setSubmitting(false);
  }

  if (!enabled) return null;

  // 开启「需要登录申请」且未登录：只显示登录入口
  if (requireLogin && !viewer) {
    return (
      <section
        className={
          embedded
            ? 'py-4 text-center'
            : 'anim-fade-in-up mt-10 rounded-lg border border-line bg-bg p-6 text-center'
        }
      >
        <ShieldCheck className="mx-auto h-8 w-8 text-primary" strokeWidth={1.5} />
        <p className="mt-3 text-sm">申请友链需要先登录</p>
        <p className="mt-1 text-xs text-fg-muted">登录后无需填写邮箱或短信验证码 直接用账号信息申请</p>
        <a
          href="/signin?redirect=/links"
          className="liquid-btn liquid-btn-sm mt-4 inline-flex items-center gap-2"
        >
          <Send className="h-4 w-4" />
          去登录
        </a>
      </section>
    );
  }

  // 申请条款未同意前：须知卡片覆盖整个申请表单（可收起 / 展开，同意后才显示表单）
  if (termsText && !termsAgreed) {
    return (
      <section className="anim-fade-in-up mt-10 overflow-hidden rounded-lg border border-line bg-bg">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium">
            <Info className="h-4 w-4 shrink-0 text-primary" />
            友情链接申请须知
          </span>
          <button
            type="button"
            onClick={() => setTermsOpen((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-muted transition-all duration-200 hover:text-primary active:scale-95"
          >
            {termsOpen ? '收起详情' : '展开详情'}
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-300 ${termsOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
        {termsOpen && (
          <div className="anim-fade-in max-h-80 overflow-y-auto border-t border-line px-4 py-3 [scrollbar-width:thin]">
            <div
              className="comment-content text-sm leading-relaxed text-fg-muted"
              dangerouslySetInnerHTML={{ __html: termsText }}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
          <span className="text-xs text-fg-muted">请先阅读上面的须知 同意后才显示申请表单</span>
          <button
            type="button"
            onClick={() => setTermsAgreed(true)}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-2"
          >
            <CheckCircle2 className="h-4 w-4" />
            我已阅读并同意
          </button>
        </div>
      </section>
    );
  }

  if (done) {
    return (
      <section
        className={
          embedded
            ? 'py-4 text-center'
            : 'anim-fade-in-up mt-10 rounded-lg border border-line bg-bg p-6 text-center'
        }
      >
        <CheckCircle2 className="mx-auto h-8 w-8 text-primary" strokeWidth={1.5} />
        <p className="mt-3 text-sm">申请已提交 审核通过后会出现在友链里</p>
      </section>
    );
  }

  // 登录用户邮箱固定取账号的 不再显示输入框；账号没有手机号且要走短信验证时才显示手机号填写框
  // 访客严格按后台字段设置显示：不显示 / 选填 / 必填，不再因「验证联系方式」强制显示
  const showEmail = viewer
    ? false
    : fields.email !== 'hidden' || effectiveVerify === 'email';
  const showPhone = viewer
    ? contactNeedsVerify && verify === 'sms' && !viewer.phone
    : fields.phone !== 'hidden' || effectiveVerify === 'sms';

  // 嵌入式单列布局下不能再用 sm:col-span-2，否则会撑出隐式第二列
  const span2 = embedded ? '' : 'sm:col-span-2';

  return (
    <section
      className={
        embedded
          ? ''
          : 'anim-fade-in-up mt-10 rounded-lg border border-line bg-bg p-5 sm:p-6'
      }
    >
      {!embedded && (
        <>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Send className="h-4 w-4 text-primary" />
            申请友链
          </h2>
          <p className="mt-1 text-sm text-fg-muted">先添加本站为友链，再在这里提交 审核通过后展示</p>
        </>
      )}
      {viewer && (
        <p className="mt-1 text-xs text-fg-muted">
          {loginTrusted
            ? '已登录 联系方式已从账号带入 无需验证码'
            : verify === 'sms' && !phoneVerified
              ? '已登录 该手机号尚未验证 请完成短信验证码验证'
              : '已登录 该邮箱尚未验证 请完成邮箱验证码验证'}
        </p>
      )}

      <form
        onSubmit={handleSubmit}
        className={embedded ? 'grid gap-3' : 'mt-4 grid gap-3 sm:grid-cols-2'}
      >
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium text-fg">
            网站名称 <span className="text-red-500">*</span>
          </span>
          <input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="输入网站名称"
            className={inputClass}
            maxLength={100}
          />
        </label>
        {fields.url !== 'hidden' && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              网站地址 {fields.url === 'required' && <span className="text-red-500">*</span>}
            </span>
            <input
              value={form.url}
              onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
              placeholder="https://example.com"
              className={inputClass}
            />
          </label>
        )}
        {fields.logo !== 'hidden' && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              网站图标 {fields.logo === 'required' && <span className="text-red-500">*</span>}
            </span>
            <input
              value={form.logo}
              onChange={(e) => setForm((f) => ({ ...f, logo: e.target.value }))}
              placeholder="https://example.com/logo.png"
              className={inputClass}
              maxLength={2048}
            />
          </label>
        )}
        {showEmail && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              联系邮箱{' '}
              {effectiveVerify === 'email' && <span className="text-red-500">*</span>}
            </span>
            <div className="relative">
              <input
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder={effectiveVerify === 'email' ? 'name@example.com 提交时需验证' : 'name@example.com'}
                type="email"
                className={`${inputClass} pr-9`}
                maxLength={200}
              />
              {/* 悬停查看当前允许注册的邮箱域名 */}
              <EmailDomainHint className="absolute right-3 top-1/2 -translate-y-1/2" />
            </div>
          </label>
        )}
        {showPhone && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              手机号 {effectiveVerify === 'sms' && <span className="text-red-500">*</span>}
            </span>
            <input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder={effectiveVerify === 'sms' ? '请输入手机号 提交时需验证' : '请输入手机号'}
              type="tel"
              className={inputClass}
              maxLength={20}
            />
          </label>
        )}
        {fields.feed !== 'hidden' && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              订阅地址 {fields.feed === 'required' && <span className="text-red-500">*</span>}
            </span>
            <input
              value={form.feed}
              onChange={(e) => setForm((f) => ({ ...f, feed: e.target.value }))}
              placeholder="https://example.com/feed.xml"
              className={inputClass}
              maxLength={2048}
            />
          </label>
        )}
        {fields.description !== 'hidden' && (
          <label className={`block space-y-1.5 ${span2}`}>
            <span className="block text-sm font-medium text-fg">
              网站简介 {fields.description === 'required' && <span className="text-red-500">*</span>}
            </span>
            <textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="介绍一下你的网站"
              rows={3}
              maxLength={500}
              className={`${inputClass} resize-none`}
            />
          </label>
        )}
        {/* 登录用户联系方式未验证：直接展示账号联系方式 + 获取验证码 + 填写验证码，验证通过后同步到账号 */}
        {contactNeedsVerify && (
          <div className={`anim-fade-in space-y-2 rounded border border-line bg-bg-secondary p-3 ${span2}`}>
            <p className="text-xs text-fg-muted">
              账号{verify === 'sms' ? '手机号' : '邮箱'}尚未验证 验证通过后自动同步为已验证
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate rounded border border-line bg-bg px-3 py-2 text-sm">
                {verify === 'sms' ? form.phone || '请先填写手机号' : form.email}
              </span>
              <button
                type="button"
                onClick={() => void sendContactCode()}
                disabled={sendingCode || cooldown > 0}
                className="liquid-btn liquid-btn-sm inline-flex shrink-0 items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {sendingCode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {cooldown > 0 ? `${cooldown} 秒后重发` : codeSent ? '重新获取' : '获取验证码'}
              </button>
            </div>
            <input
              value={verify === 'sms' ? form.smsCode : form.emailCode}
              onChange={(e) =>
                setForm((f) => (verify === 'sms' ? { ...f, smsCode: e.target.value } : { ...f, emailCode: e.target.value }))
              }
              inputMode="numeric"
              placeholder="验证码"
              className={inputClass}
              maxLength={10}
            />
          </div>
        )}
        {fields.backlink !== 'hidden' && (
          <label className="block space-y-1.5">
            <span className="block text-sm font-medium text-fg">
              友链页面 {fields.backlink === 'required' && <span className="text-red-500">*</span>}
            </span>
            <input
              value={form.backlink}
              onChange={(e) => setForm((f) => ({ ...f, backlink: e.target.value }))}
              placeholder="您站上放置本站链接的页面 如 https://example.com/links"
              className={inputClass}
              maxLength={300}
            />
          </label>
        )}
        <div className={`${span2} flex flex-wrap items-center justify-between gap-3`}>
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

      {/* 联系方式验证弹窗：开启验证时点提交先弹框，验证通过后再真正提交 */}
      {verifyOpen && (
        <div
          className="anim-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!submitting) setVerifyOpen(false);
          }}
        >
          <div
            className="anim-fade-in-up w-full max-w-sm rounded-lg border border-line bg-bg p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="h-4 w-4 text-primary" />
              验证{effectiveVerify === 'sms' ? '手机号' : '邮箱'}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-fg-muted">
              提交前需完成联系方式验证 验证码 5 分钟内有效 通过后自动提交申请
            </p>

            <div className="mt-3 space-y-2">
              {viewer && (effectiveVerify === 'sms' ? form.phone : form.email) ? (
                <p className="break-all rounded border border-line bg-bg-secondary px-3 py-2 text-sm">
                  {effectiveVerify === 'sms' ? form.phone : form.email}
                </p>
              ) : (
                <input
                  value={effectiveVerify === 'sms' ? form.phone : form.email}
                  onChange={(e) =>
                    setForm((f) =>
                      effectiveVerify === 'sms' ? { ...f, phone: e.target.value } : { ...f, email: e.target.value }
                    )
                  }
                  type={effectiveVerify === 'sms' ? 'tel' : 'email'}
                  placeholder={effectiveVerify === 'sms' ? '手机号' : '联系邮箱'}
                  className={inputClass}
                  maxLength={effectiveVerify === 'sms' ? 20 : 200}
                />
              )}
              <div className="flex gap-2">
                <input
                  value={effectiveVerify === 'sms' ? form.smsCode : form.emailCode}
                  onChange={(e) =>
                    setForm((f) =>
                      effectiveVerify === 'sms'
                        ? { ...f, smsCode: e.target.value }
                        : { ...f, emailCode: e.target.value }
                    )
                  }
                  placeholder="6 位验证码"
                  className={inputClass}
                  maxLength={10}
                  inputMode="numeric"
                />
                <button
                  type="button"
                  onClick={sendContactCode}
                  disabled={sendingCode || cooldown > 0}
                  className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded border border-line bg-bg px-3 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sendingCode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : effectiveVerify === 'sms' ? (
                    <Smartphone className="h-3.5 w-3.5" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  {cooldown > 0 ? `${cooldown}s` : codeSent ? '重新发送' : '发送验证码'}
                </button>
              </div>
              {message && (
                <p className={`text-xs ${message.type === 'ok' ? 'text-primary' : 'text-red-500'}`}>
                  {message.text}
                </p>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyOpen(false)}
                disabled={submitting}
                className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:border-fg-muted/50 active:scale-95 disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!currentCode()) {
                    setMessage({ type: 'error', text: '请填写验证码' });
                    return;
                  }
                  void submitApplication();
                }}
                disabled={submitting}
                className="liquid-btn liquid-btn-sm inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                验证并提交
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 人机验证弹窗：点提交申请时才弹出 与登录一致 */}
      {captchaDialog}
    </section>
  );
}
