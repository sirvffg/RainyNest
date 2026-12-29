'use client';

// app/banned/BannedAppeal.tsx — 封禁申诉表单与处理进度
// 提交后服务端写入凭证 Cookie，页面再次打开会直接显示申诉状态与管理员留言
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  KeyRound,
  Loader2,
  Mail,
  Send,
  ShieldBan,
  Smartphone,
  XCircle,
} from 'lucide-react';
import CaptchaField, { type CaptchaPayload } from '@/components/shared/CaptchaField';
import type { AppealView } from '@/lib/ban';

interface Props {
  ip: string;
  ipBanReason: string | null;
  ipBanExpiresAt: string | null;
  /** 当前 IP 是否处于封禁中 */
  ipBanned: boolean;
  account: { username: string; reason: string | null; expiresAt: string | null } | null;
  /** 关联账号是否处于封禁中 */
  accountBanned: boolean;
  /** 当前登录用户（未登录为 null） */
  viewer: { username: string; displayName: string; banned: boolean } | null;
  initialAppeal: AppealView | null;
  /** 上一次已处理完的申诉：当前又被封禁时只做提示，不展示旧留言 */
  staleAppeal?: { token: string; status: string } | null;
  /** 通过 ?token= 打开时携带的申诉编号：用于换设备查看进度 */
  queryToken: string;
  /** 站长联系邮箱：申诉页兜底联系方式 */
  contactEmail: string | null;
  /** 当前是否已登录：未登录时提供登录入口，便于按账号申诉 */
  isLoggedIn: boolean;
  /** 可用的验证码登录方式：由站点开关与通知通道配置决定 */
  loginMethods: { email: boolean; sms: boolean };
}

/** 申诉诉求选项 */
const TARGETS: { key: 'ip' | 'user' | 'both'; label: string; desc: string }[] = [
  { key: 'ip', label: '仅解封 IP', desc: '只解除当前 IP 的访问限制' },
  { key: 'user', label: '仅解封账号', desc: '只解除账号封禁，IP 限制保留' },
  { key: 'both', label: '解封 IP 和账号', desc: '账号与当前 IP 一起解除' },
];

const TARGET_LABEL: Record<string, string> = {
  ip: '仅解封 IP',
  user: '仅解封账号',
  both: '解封 IP 和账号',
};

const STATUS_META: Record<string, { label: string; cls: string; icon: typeof Clock3 }> = {
  PENDING: { label: '等待处理', cls: 'bg-amber-50 text-amber-600 border-amber-200', icon: Clock3 },
  APPROVED: { label: '申诉通过', cls: 'bg-emerald-50 text-emerald-600 border-emerald-200', icon: CheckCircle2 },
  REJECTED: { label: '申诉未通过', cls: 'bg-red-50 text-red-600 border-red-200', icon: XCircle },
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

/** 剩余时长：到期时间转换成「X 天 / X 小时 / X 分钟」 */
function remainingLabel(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return '即将解除';
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days} 天`;
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours} 小时`;
  return `${Math.max(1, Math.ceil(ms / 60_000))} 分钟`;
}

/** 把 reply 文本拆成对话：每段以【站长】/【申诉人】开头 */
function parseThread(reply: string | null): { role: 'admin' | 'user'; text: string }[] {
  if (!reply) return [];
  return reply
    .split(/\n{1,2}(?=【站长】|【申诉人】)/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (block.startsWith('【申诉人】')) return { role: 'user' as const, text: block.slice(5).trim() };
      if (block.startsWith('【站长】')) return { role: 'admin' as const, text: block.slice(4).trim() };
      // 旧数据没有前缀：统一当作站长留言
      return { role: 'admin' as const, text: block };
    });
}

export default function BannedAppeal({
  ip,
  ipBanReason,
  ipBanExpiresAt,
  ipBanned,
  account,
  accountBanned,
  viewer,
  initialAppeal,
  staleAppeal = null,
  queryToken,
  contactEmail,
  isLoggedIn,
  loginMethods,
}: Props) {
  const router = useRouter();
  // IP 封禁提示里的「立即关联账号」需要把视线带到登录区
  const loginRef = useRef<HTMLFormElement>(null);
  const loginNameRef = useRef<HTMLInputElement>(null);
  const [appeal, setAppeal] = useState<AppealView | null>(initialAppeal);
  const [content, setContent] = useState('');
  // 申诉诉求按实际封禁来源给：只封 IP 就不展示「仅解封账号」这类无效选项
  const targetOptions = ipBanned && accountBanned ? TARGETS : ipBanned ? [TARGETS[0]] : accountBanned ? [TARGETS[1]] : TARGETS;
  const [target, setTarget] = useState<'ip' | 'user' | 'both'>(
    ipBanned && !accountBanned ? 'ip' : !ipBanned && accountBanned ? 'user' : 'both'
  );
  const [contact, setContact] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaPayload>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resetKey, setResetKey] = useState(0);
  // 与站长对话：回复走 PUT，凭证是服务端签发的 Cookie
  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(false);
  const [replyError, setReplyError] = useState('');
  // 封禁页专用登录：只写申诉身份 Cookie，登录成功后刷新页面让服务端识别身份
  // 三种方式：密码 / 邮箱验证码 / 短信验证码（后两种按站点开关展示）
  const [loginMode, setLoginMode] = useState<'password' | 'email' | 'sms'>('password');
  const [loginName, setLoginName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [codeTarget, setCodeTarget] = useState('');
  const [codeValue, setCodeValue] = useState('');
  const [codeSending, setCodeSending] = useState(false);
  const [codeHint, setCodeHint] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [loginCaptcha, setLoginCaptcha] = useState<CaptchaPayload>({});
  const [loginResetKey, setLoginResetKey] = useState(0);
  // 申诉编号查询：换设备 / 清缓存后也能找回进度
  const [queryInput, setQueryInput] = useState('');
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState('');
  const [copied, setCopied] = useState(false);

  // 发送成功后 60 秒倒计时，与服务端同一目标的发送间隔保持一致
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  // 申诉进度轮询：站长处理 / 留言后无需手动刷新
  const appealId = appeal?.id ?? '';
  useEffect(() => {
    if (!appealId) return;
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch('/api/ban/appeal', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as { appeal?: AppealView | null };
        if (alive && data.appeal) setAppeal(data.appeal);
      } catch {
        /* 轮询失败静默重试 */
      }
    };
    const timer = window.setInterval(tick, 25_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [appealId]);

  // 用申诉编号打开：服务端已带回详情，这里再请求一次把凭证写回本机
  useEffect(() => {
    if (!queryToken) return;
    void fetch(`/api/ban/appeal?token=${encodeURIComponent(queryToken)}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { appeal?: AppealView | null }) => {
        if (data.appeal) setAppeal(data.appeal);
      })
      .catch(() => {});
  }, [queryToken]);

  const finishLogin = () => {
    setLoginPassword('');
    setCodeValue('');
    router.refresh();
  };

  const submitLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loginLoading) return;
    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await fetch('/api/ban/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginName.trim(), password: loginPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data.error || '登录失败');
        return;
      }
      finishLogin();
    } catch {
      setLoginError('网络异常 请稍后重试');
    } finally {
      setLoginLoading(false);
    }
  };

  const sendLoginCode = async () => {
    if (codeSending || countdown > 0) return;
    const target = codeTarget.trim();
    if (!target) {
      setLoginError(loginMode === 'email' ? '请填写邮箱地址' : '请填写手机号');
      return;
    }
    setCodeSending(true);
    setLoginError('');
    setCodeHint('');
    try {
      const res = await fetch('/api/ban/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: loginMode,
          target,
          captcha: loginCaptcha.code || '',
          turnstileToken: loginCaptcha.turnstileToken || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      setLoginResetKey((v) => v + 1);
      if (!res.ok) {
        setLoginError(data.error || '验证码发送失败');
        return;
      }
      setCountdown(60);
      setCodeHint(`验证码已发送 请查收${loginMode === 'email' ? '邮件' : '短信'}`);
    } catch {
      setLoginError('网络异常 请稍后重试');
    } finally {
      setCodeSending(false);
    }
  };

  const submitCodeLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loginLoading) return;
    if (!codeTarget.trim() || codeValue.trim().length < 4) {
      setLoginError('请填写完整信息');
      return;
    }
    setLoginLoading(true);
    setLoginError('');
    try {
      const res = await fetch('/api/ban/code', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: loginMode, target: codeTarget.trim(), code: codeValue.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data.error || '登录失败');
        return;
      }
      finishLogin();
    } catch {
      setLoginError('网络异常 请稍后重试');
    } finally {
      setLoginLoading(false);
    }
  };

  /** 用申诉编号查询进度：编号即凭证，换设备也能找回 */
  const lookupAppeal = async () => {
    const token = queryInput.trim();
    if (token.length !== 36) {
      setQueryError('请输入完整申诉编号');
      return;
    }
    setQueryLoading(true);
    setQueryError('');
    try {
      const res = await fetch(`/api/ban/appeal?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { appeal?: AppealView | null; error?: string };
      if (!res.ok) {
        setQueryError(data.error || '查询失败 请稍后再试');
        return;
      }
      if (!data.appeal) {
        setQueryError('没有找到对应的申诉');
        return;
      }
      setAppeal(data.appeal);
    } catch {
      setQueryError('网络异常 请稍后再试');
    } finally {
      setQueryLoading(false);
    }
  };

  const copyToken = async () => {
    if (!appeal) return;
    try {
      await navigator.clipboard.writeText(appeal.token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* 复制失败时用户可手动选中 */
    }
  };

  const thread = parseThread(appeal?.reply ?? null);

  // 可用登录方式：密码始终可用，邮箱 / 短信按站点开关追加
  const loginModes: { key: 'password' | 'email' | 'sms'; label: string; icon: typeof Mail }[] = [
    { key: 'password', label: '密码', icon: KeyRound },
    ...(loginMethods.email ? [{ key: 'email' as const, label: '邮箱验证码', icon: Mail }] : []),
    ...(loginMethods.sms ? [{ key: 'sms' as const, label: '短信验证码', icon: Smartphone }] : []),
  ];

  const sendReply = async () => {
    if (replying || replyText.trim().length < 2) return;
    setReplying(true);
    setReplyError('');
    try {
      const res = await fetch('/api/ban/appeal', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: replyText.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { appeal?: AppealView; error?: string };
      if (!res.ok) {
        setReplyError(data.error || '发送失败 请稍后再试');
        return;
      }
      if (data.appeal) setAppeal(data.appeal);
      setReplyText('');
    } catch {
      setReplyError('网络异常 请稍后再试');
    } finally {
      setReplying(false);
    }
  };

  const submit = async () => {
    if (submitting) return;
    setError('');
    if (content.trim().length < 10) {
      setError('申诉说明至少 10 个字');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/ban/appeal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: content.trim(),
          contact: contact.trim(),
          target,
          captcha: captcha.code || '',
          turnstileToken: captcha.turnstileToken || '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        appeal?: AppealView | null;
        error?: string;
      };
      // 已有待处理申诉时也会带回申诉详情，直接展示进度
      if (data.appeal) setAppeal(data.appeal);
      if (!res.ok) {
        setError(data.error || '提交失败 请稍后再试');
        setResetKey((v) => v + 1);
        return;
      }
      setContent('');
    } catch {
      setError('网络异常 请稍后再试');
    } finally {
      setSubmitting(false);
    }
  };

  const status = appeal ? STATUS_META[appeal.status] || STATUS_META.PENDING : null;
  const StatusIcon = status?.icon;
  // 到期展示：优先展示当前生效的封禁来源，临时封禁带剩余时长
  const banActive = ipBanned || accountBanned;
  const expiryIso = ipBanned ? ipBanExpiresAt : accountBanned ? account?.expiresAt ?? null : null;
  const expiryText = !banActive
    ? '已解除'
    : expiryIso
      ? `${formatTime(expiryIso)}（剩余 ${remainingLabel(expiryIso)}）`
      : '永久';

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-secondary px-4 py-10">
      <div className="anim-fade-in-up w-full max-w-xl">
        <div className="rounded-xl border border-line bg-bg p-6 shadow-sm sm:p-8">
          {/* 头部：图标 + 标题 */}
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-500">
              <ShieldBan className="h-5 w-5" strokeWidth={1.5} />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold tracking-tight">当前访问受限</h1>
              <p className="mt-1 text-sm text-fg-muted">
                该 IP 或账号已被本站限制访问。若认为属于误封，可在下方提交申诉。
              </p>
            </div>
          </div>

          {/* IP 被封时提示关联账号：账号可能同时被封，先关联才能一并核对与申诉 */}
          {ipBanned && (
            <div className="anim-fade-in-up mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
              <p className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.8} />
                该 IP 已被封禁 关联账号可能同时受影响
              </p>
              <p className="mt-1 text-amber-600">
                {accountBanned
                  ? `已关联账号 @${account?.username} 账号封禁信息已一并展示`
                  : isLoggedIn && viewer
                    ? `已关联账号 @${viewer.username} 当前账号未被封禁`
                    : '建议先关联账号 申诉会一并核对账号状态 处理更快'}
              </p>
              {!isLoggedIn && (
                <button
                  type="button"
                  onClick={() => {
                    loginRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    window.setTimeout(() => loginNameRef.current?.focus(), 300);
                  }}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-700 transition-all duration-200 hover:bg-amber-100 active:scale-95"
                >
                  <KeyRound className="h-3 w-3" strokeWidth={1.8} />
                  立即关联账号
                </button>
              )}
            </div>
          )}

          {/* 封禁页专用登录：被封 IP 时正常登录入口被整站拦截，这里只用于确认申诉身份 */}
          {!isLoggedIn && (
            <form
              ref={loginRef}
              onSubmit={loginMode === 'password' ? submitLogin : submitCodeLogin}
              className="anim-fade-in-up mt-4 rounded-lg border border-line bg-bg-secondary/40 p-3"
            >
              <div className="mb-2 text-xs text-fg-muted">
                {ipBanReason
                  ? '当前 IP 被封禁 正常登录入口已被拦截 可在此验证身份 仅用于申诉关联账号'
                  : '登录后申诉会直接关联你的账号 处理更快'}
              </div>

              {/* 登录方式切换：密码 / 邮箱验证码 / 短信验证码 */}
              <div className="mb-2 flex flex-wrap gap-1.5">
                {loginModes.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setLoginMode(key);
                      setLoginError('');
                      setCodeHint('');
                    }}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] transition-all duration-200 active:scale-95 ${
                      loginMode === key
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-line bg-bg text-fg-muted hover:border-primary/40 hover:text-primary'
                    }`}
                  >
                    <Icon className="h-3 w-3" strokeWidth={1.8} />
                    {label}
                  </button>
                ))}
              </div>

              {loginMode === 'password' ? (
                <div key="password" className="anim-fade-in grid gap-2 sm:grid-cols-2">
                  <input
                    ref={loginNameRef}
                    value={loginName}
                    onChange={(e) => setLoginName(e.target.value)}
                    autoComplete="username"
                    maxLength={120}
                    placeholder="用户名或邮箱"
                    className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    autoComplete="current-password"
                    maxLength={200}
                    placeholder="密码"
                    className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              ) : (
                <div key={loginMode} className="anim-fade-in space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={codeTarget}
                      onChange={(e) => setCodeTarget(e.target.value)}
                      autoComplete={loginMode === 'email' ? 'email' : 'tel'}
                      maxLength={120}
                      placeholder={loginMode === 'email' ? '邮箱地址' : '手机号'}
                      className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                    <button
                      type="button"
                      onClick={sendLoginCode}
                      disabled={codeSending || countdown > 0}
                      className="w-[104px] shrink-0 rounded border border-primary bg-primary/10 px-2 py-1.5 text-[11px] font-medium text-primary transition-all duration-200 hover:bg-primary/15 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {codeSending ? '发送中' : countdown > 0 ? `${countdown} 秒后重发` : '获取验证码'}
                    </button>
                  </div>
                  <input
                    value={codeValue}
                    onChange={(e) => setCodeValue(e.target.value)}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6 位验证码"
                    className="w-full rounded border border-line bg-bg px-2.5 py-1.5 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                  <CaptchaField scene="login" resetKey={loginResetKey} onChange={setLoginCaptcha} />
                  {codeHint && <p className="anim-fade-in text-[11px] text-emerald-600">{codeHint}</p>}
                </div>
              )}

              {loginError && <p className="mt-1.5 text-[11px] text-red-500">{loginError}</p>}
              <button
                type="submit"
                disabled={loginLoading}
                className="mt-2 rounded border border-primary bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary transition-all duration-200 hover:bg-primary/15 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loginLoading ? '登录中...' : loginMode === 'password' ? '登录并关联申诉' : '验证并登录'}
              </button>
            </form>
          )}

          {/* 封禁信息 */}
          <div className="mt-5 space-y-2 rounded-lg border border-line bg-bg-secondary/60 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-fg-muted">访问 IP</span>
              <span className="font-mono font-medium">{ip || '未知'}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-fg-muted">登录用户</span>
              <span className="flex min-w-0 items-center gap-1.5">
                {viewer ? (
                  <>
                    <span className="truncate font-medium" title={viewer.displayName}>
                      {viewer.displayName || viewer.username}
                    </span>
                    <span className="shrink-0 font-mono text-fg-muted">@{viewer.username}</span>
                    {viewer.banned && (
                      <span className="shrink-0 rounded-full border border-red-200 bg-red-50 px-1.5 text-[10px] text-red-500">
                        已封禁
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-fg-muted">未登录</span>
                )}
              </span>
            </div>
            {account && account.username !== viewer?.username && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-fg-muted">关联账号</span>
                <span className="truncate font-medium">@{account.username}</span>
              </div>
            )}
            {/* IP 与账号可能同时被封：分开列出，避免账号永久封禁被 IP 的到期时间掩盖 */}
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-fg-muted">封禁原因</span>
              <span className="text-right font-medium">
                {ipBanned && accountBanned
                  ? [ipBanReason && `IP：${ipBanReason}`, account?.reason && `账号：${account.reason}`]
                      .filter((v): v is string => Boolean(v))
                      .join(' / ') || '未填写原因'
                  : ipBanReason || account?.reason || appeal?.banReason || '未填写原因'}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="shrink-0 text-fg-muted">到期时间</span>
              <span className="text-right font-medium">
                {ipBanned && (
                  <span className="block">
                    {accountBanned ? 'IP：' : ''}
                    {ipBanExpiresAt
                      ? `${formatTime(ipBanExpiresAt)}（剩余 ${remainingLabel(ipBanExpiresAt)}）`
                      : '永久'}
                  </span>
                )}
                {accountBanned && (
                  <span className="block">
                    {ipBanned ? '账号：' : ''}
                    {account?.expiresAt
                      ? `${formatTime(account.expiresAt)}（剩余 ${remainingLabel(account.expiresAt)}）`
                      : '永久'}
                  </span>
                )}
                {!ipBanned && !accountBanned && expiryText}
              </span>
            </div>
          </div>

          {/* 已有申诉：展示进度与双方对话 */}
          {appeal ? (
            <div className="mt-5 space-y-3">
              {appeal.status === 'APPROVED' && !banActive && (
                <div className="anim-fade-in rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">
                  <p className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                    申诉已通过 封禁已解除
                  </p>
                  <p className="mt-1 text-emerald-600">现在可以正常访问本站，若仍无法访问请回复说明情况。</p>
                  <button
                    type="button"
                    onClick={() => router.push('/')}
                    className="mt-2 rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] text-emerald-700 transition-all duration-200 hover:bg-emerald-50 active:scale-95"
                  >
                    返回首页
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">申诉进度</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${status?.cls}`}
                >
                  {StatusIcon && <StatusIcon className="h-3 w-3" strokeWidth={1.5} />}
                  {status?.label}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-fg-muted">
                <span>申诉编号</span>
                <span className="font-mono">{appeal.token.slice(0, 8).toUpperCase()}</span>
                <button
                  type="button"
                  onClick={copyToken}
                  title={appeal.token}
                  className="rounded border border-line px-1.5 py-0.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                >
                  {copied ? '已复制' : '复制完整编号'}
                </button>
                <span>换设备时可凭编号查看进度</span>
              </div>

              <div className="rounded-lg border border-line p-3">
                <div className="text-[11px] text-fg-muted">我在 {formatTime(appeal.createdAt)} 提交</div>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{appeal.content}</p>
                <div className="mt-1.5 text-[11px] text-fg-muted">
                  申诉诉求：{TARGET_LABEL[appeal.target] || '解封 IP 和账号'}
                </div>
              </div>

              {thread.length > 0 ? (
                <div className="space-y-2">
                  {thread.map((msg, i) => (
                    <div
                      key={i}
                      className={`rounded-lg border p-3 ${
                        msg.role === 'admin'
                          ? 'border-primary/20 bg-primary/5'
                          : 'ml-6 border-line bg-bg-secondary/60'
                      }`}
                    >
                      <div
                        className={`flex items-center gap-1 text-[11px] font-medium ${
                          msg.role === 'admin' ? 'text-primary' : 'text-fg-muted'
                        }`}
                      >
                        <Mail className="h-3 w-3" strokeWidth={1.5} />
                        {msg.role === 'admin' ? '站长留言' : '我的回复'}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{msg.text}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-fg-muted">站长处理后会在这里留言，请稍后刷新页面查看。</p>
              )}

              {/* 回复框：站长留言后可继续沟通，驳回后回复视为重新申诉 */}
              <div className="rounded-lg border border-line p-3">
                <textarea
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="回复站长或补充说明"
                  className="w-full resize-y rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                {replyError && (
                  <div className="mt-1 flex items-start gap-1.5 text-xs text-red-600">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                    <span>{replyError}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={sendReply}
                  disabled={replying || replyText.trim().length < 2}
                  className="liquid-btn liquid-btn-sm mt-2 inline-flex w-full items-center justify-center gap-1.5 py-2 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {replying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {replying ? '发送中' : '发送回复'}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {staleAppeal && (
                <div className="anim-fade-in rounded-lg border border-line bg-bg-secondary/40 p-3 text-xs text-fg-muted">
                  上一次申诉（编号 {staleAppeal.token.slice(0, 8).toUpperCase()}）已
                  {staleAppeal.status === 'APPROVED' ? '通过' : '驳回'}，本次为新的封禁，
                  请重新提交申诉。
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs text-fg-muted">申诉诉求</label>
                <div className="grid gap-1.5 sm:grid-cols-3">
                  {targetOptions.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setTarget(item.key)}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-all duration-200 active:scale-[0.98] ${
                        target === item.key
                          ? 'border-primary bg-primary/5'
                          : 'border-line hover:border-primary/40 hover:bg-bg-secondary/50'
                      }`}
                    >
                      <span
                        className={`block text-xs font-medium ${
                          target === item.key ? 'text-primary' : 'text-fg'
                        }`}
                      >
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-snug text-fg-muted">{item.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-fg-muted">申诉说明</label>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={5}
                  maxLength={1000}
                  placeholder="请说明情况，便于站长核实是否误封"
                  className="w-full resize-y rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <div className="mt-1 text-right text-[11px] text-fg-muted">{content.length}/1000</div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-fg-muted">
                  {isLoggedIn ? '联系方式（选填 通知默认发到账号邮箱）' : '联系方式（选填）'}
                </label>
                <input
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  maxLength={120}
                  placeholder="邮箱或其它可联系到你的方式"
                  className="w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </div>

              <CaptchaField scene="ban-appeal" resetKey={resetKey} onChange={setCaptcha} />

              {error && (
                <div className="flex items-start gap-1.5 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="button"
                onClick={submit}
                disabled={submitting}
                className="liquid-btn liquid-btn-sm inline-flex w-full items-center justify-center gap-1.5 py-2.5 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {submitting ? '提交中' : '提交申诉'}
              </button>

              {/* 已有申诉：换设备 / 清缓存后凭编号找回进度 */}
              <div className="rounded-lg border border-line bg-bg-secondary/40 p-3">
                <p className="text-xs font-medium">已有申诉？用编号查询进度</p>
                <div className="mt-2 flex gap-2">
                  <input
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void lookupAppeal();
                    }}
                    placeholder="粘贴完整申诉编号"
                    className="w-full rounded border border-line bg-bg px-2.5 py-1.5 font-mono text-xs outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                  <button
                    type="button"
                    onClick={() => void lookupAppeal()}
                    disabled={queryLoading}
                    className="shrink-0 rounded border border-primary bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-primary transition-all duration-200 hover:bg-primary/15 active:scale-95 disabled:opacity-60"
                  >
                    {queryLoading ? '查询中' : '查询'}
                  </button>
                </div>
                {queryError && <p className="mt-1.5 text-[11px] text-red-500">{queryError}</p>}
              </div>
            </div>
          )}
        </div>

        <p className="mt-4 text-center text-[11px] text-fg-muted">
          申诉会直接发送给站长 处理结果在本页自动刷新
          {contactEmail ? ` · 也可邮件联系 ${contactEmail}` : ''}
        </p>
      </div>
    </div>
  );
}
