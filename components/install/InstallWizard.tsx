'use client';

// 安装向导：四步状态机（环境检查 → 站点信息 → 管理员 → 完成）
// 服务端仍然会完整校验一遍，这里只做即时反馈
import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Circle,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import Toggle from '@/components/admin/Toggle';

export interface InstallCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  fatal: boolean;
}

export interface InstallDefaults {
  siteTitle: string;
  siteDescription: string;
  siteUrl: string;
}

const STEPS = ['环境检查', '站点信息', '管理员账号', '完成'];

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function InstallWizard({
  checks,
  defaults,
}: {
  checks: InstallCheck[];
  defaults: InstallDefaults;
}) {
  const [step, setStep] = useState(0);
  const [siteTitle, setSiteTitle] = useState(defaults.siteTitle);
  const [siteUrl, setSiteUrl] = useState(defaults.siteUrl);
  const [siteDescription, setSiteDescription] = useState(defaults.siteDescription);
  // 默认自动识别：.env 不写 NEXTAUTH_URL，按请求 Host 判断，换域名/IP 不用改配置
  const [autoOrigin, setAutoOrigin] = useState(true);
  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [withDemo, setWithDemo] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);

  const fatalFailed = useMemo(() => checks.some((item) => item.fatal && !item.ok), [checks]);

  function validateSite(): string | null {
    if (!siteTitle.trim()) return '请填写站点名称';
    if (!siteUrl.trim()) return '请填写站点地址';
    try {
      const parsed = new URL(siteUrl.trim());
      if (!/^https?:$/.test(parsed.protocol)) return '站点地址需要以 http:// 或 https:// 开头';
    } catch {
      return '站点地址格式不正确';
    }
    return null;
  }

  function validateAdmin(): string | null {
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username.trim())) return '用户名 3-32 位，仅限字母、数字、下划线与短横线';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return '请填写正确的邮箱';
    if (password.length < 8) return '密码至少 8 位';
    if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return '密码需要同时包含字母和数字';
    if (password !== confirm) return '两次输入的密码不一致';
    return null;
  }

  async function submit() {
    const problem = validateAdmin() ?? validateSite();
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch('/api/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          site: {
            title: siteTitle.trim(),
            url: siteUrl.trim(),
            description: siteDescription.trim() || null,
            autoOrigin,
          },
          admin: {
            username: username.trim(),
            email: email.trim(),
            displayName: displayName.trim() || null,
            password,
          },
          withDemo,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || '安装失败');
      setFinished(true);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : '安装失败');
    } finally {
      setSubmitting(false);
    }
  }

  function next() {
    setError('');
    if (step === 0) {
      if (fatalFailed) return;
      setStep(1);
      return;
    }
    if (step === 1) {
      const problem = validateSite();
      if (problem) {
        setError(problem);
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) void submit();
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-12">
      <div className="anim-fade-in-up text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs text-primary">
          <Sparkles className="h-3.5 w-3.5" />
          RainyNest
        </span>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">安装向导</h1>
        <p className="mt-1 text-sm text-fg-muted">四步完成部署 之后就可以进入后台</p>
      </div>

      <div className="mt-8 flex items-center">
        {STEPS.map((label, index) => {
          const done = finished ? true : index < step;
          const active = index === step && !finished;
          return (
            <div key={label} className="flex flex-1 items-center">
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs transition-all duration-300 ${
                    done
                      ? 'border-primary bg-primary text-white'
                      : active
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-line bg-bg text-fg-muted'
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                </span>
                <span
                  className={`hidden text-xs transition-colors duration-300 sm:inline ${
                    active ? 'text-fg' : 'text-fg-muted'
                  }`}
                >
                  {label}
                </span>
              </div>
              {index < STEPS.length - 1 && (
                <span
                  className={`mx-3 h-px flex-1 transition-colors duration-500 ${
                    index < step || finished ? 'bg-primary' : 'bg-line'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      <div
        key={step}
        className="anim-fade-in-up mt-6 rounded-xl border border-line bg-bg p-6 shadow-sm transition-all duration-300"
      >
        {step === 0 && (
          <div className="space-y-3">
            <p className="text-sm font-medium">运行环境</p>
            <ul className="divide-y divide-line/70">
              {checks.map((item) => (
                <li key={item.key} className="flex items-start gap-3 py-2.5">
                  <span className="mt-0.5 shrink-0">
                    {item.ok ? (
                      <Check className="h-4 w-4 text-primary" />
                    ) : item.fatal ? (
                      <AlertCircle className="h-4 w-4 text-red-500" />
                    ) : (
                      <Circle className="h-4 w-4 text-fg-muted" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm">{item.label}</p>
                    <p className="mt-0.5 break-all text-xs text-fg-muted">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
            {fatalFailed && (
              <p className="rounded bg-red-500/10 px-3 py-2 text-xs text-red-500">
                存在未通过的必需项 先按说明处理后再继续
              </p>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">站点名称</label>
              <input className={inputClass} value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">站点地址</label>
              <input
                className={inputClass}
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://example.com"
              />
              <p className="text-xs text-fg-muted">用于生成绝对链接与 RSS 地址 反代后填对外访问的域名</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">站点描述</label>
              <textarea
                className={`${inputClass} resize-none`}
                rows={3}
                value={siteDescription}
                onChange={(e) => setSiteDescription(e.target.value)}
              />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-line px-4 py-3 transition-colors duration-300 hover:border-primary/30">
              <div className="min-w-0">
                <p className="text-sm">自动识别访问地址</p>
                <p className="mt-0.5 text-xs text-fg-muted">
                  {autoOrigin
                    ? '开启后 .env 不写 NEXTAUTH_URL 按访问的域名自动判断 IP 与域名都能进 换域名无需改配置'
                    : '关闭后把上方站点地址固定写入 .env 的 NEXTAUTH_URL 只有该地址能登录 重启进程后生效'}
                </p>
              </div>
              <Toggle checked={autoOrigin} onChange={setAutoOrigin} label="自动识别访问地址" />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">用户名</label>
                <input className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">显示名称</label>
                <input
                  className={inputClass}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="留空使用用户名"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">邮箱</label>
              <input
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="用于找回密码与站长通知"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">密码</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={inputClass}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm text-fg-muted">确认密码</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  className={inputClass}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-line px-4 py-3">
              <div>
                <p className="text-sm">导入示例内容</p>
                <p className="mt-0.5 text-xs text-fg-muted">写入一篇示例文章 若干页面 说说与默认菜单 之后可以随时删除</p>
              </div>
              <Toggle checked={withDemo} onChange={setWithDemo} label="导入示例内容" />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4 text-center">
            <span className="anim-fade-in-up inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ShieldCheck className="h-6 w-6" />
            </span>
            <div>
              <p className="text-base font-medium">安装完成</p>
              <p className="mt-1 text-sm text-fg-muted">
                使用刚才创建的账号登录后台 建议先改一次密码并在站点设置里补全信息
              </p>
            </div>
            <div className="rounded-lg bg-bg-secondary px-4 py-3 text-left text-xs leading-relaxed text-fg-muted">
              <p>站点地址 {siteUrl}</p>
              <p className="mt-1">管理员 {username}</p>
              <p className="mt-1">
                登录地址 {autoOrigin ? '按访问的域名自动识别' : `固定为 ${siteUrl}`}
              </p>
            </div>
            {!autoOrigin && (
              <p className="rounded-lg bg-amber-500/10 px-4 py-3 text-left text-xs leading-relaxed text-amber-600">
                已把 .env 的 NEXTAUTH_URL 固定为上面的地址 重启一次进程后生效
              </p>
            )}
          </div>
        )}

        {error && (
          <p className="anim-fade-in mt-4 rounded bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setStep((value) => Math.max(0, value - 1))}
          disabled={step === 0 || step === 3 || submitting}
          className="inline-flex items-center gap-1.5 rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowLeft className="h-4 w-4" />
          上一步
        </button>

        {step === 3 ? (
          <button
            type="button"
            onClick={() => {
              window.location.href = '/signin?installed=1';
            }}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-5 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover hover:scale-[1.02] active:scale-[0.98]"
          >
            前往登录
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={next}
            disabled={submitting || (step === 0 && fatalFailed)}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-5 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover hover:scale-[1.02] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                正在安装
              </>
            ) : (
              <>
                {step === 2 ? '开始安装' : '下一步'}
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
