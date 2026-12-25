'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Save,
  Settings2,
  XCircle,
  Zap,
} from 'lucide-react';
import Toggle from '@/components/admin/Toggle';
import { PROVIDER_MAP, type ProviderKey } from '../meta';
import { ProviderIcon } from '../icons';

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60';

export default function AuthProviderDetailClient({
  providerKey,
  canEdit,
  initialValues,
  initialHasSecret,
  initialToggle,
  mailReady,
  smsReady,
  roleOptions = [],
}: {
  providerKey: ProviderKey;
  canEdit: boolean;
  initialValues: Record<string, string>;
  initialHasSecret: Record<string, boolean>;
  initialToggle: boolean;
  mailReady: boolean;
  smsReady: boolean;
  roleOptions?: Array<{ value: string; label: string }>;
}) {
  const meta = PROVIDER_MAP[providerKey];
  const fields = meta.fields ?? [];
  const router = useRouter();
  const showSetting = Boolean(meta.toggleKey) || fields.length > 0;

  const [tab, setTab] = useState<'detail' | 'setting'>(showSetting ? 'setting' : 'detail');
  const [values, setValues] = useState(initialValues);
  const [hasSecret, setHasSecret] = useState(initialHasSecret);
  const [toggle, setToggle] = useState(initialToggle);
  const [savingToggle, setSavingToggle] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [msg]);

  function isConfigured(): boolean {
    if (meta.key === 'github') {
      return Boolean(values.oauthGithubId?.trim() && hasSecret.oauthGithubSecret);
    }
    if (meta.key === 'google') {
      return Boolean(values.oauthGoogleId?.trim() && hasSecret.oauthGoogleSecret);
    }
    if (meta.key === 'wechat') {
      return Boolean(values.oauthWechatId?.trim() && hasSecret.oauthWechatSecret);
    }
    return true;
  }

  const configured = isConfigured();
  const channelGated =
    meta.requireChannel === 'mail'
      ? !mailReady
      : meta.requireChannel === 'sms'
        ? !smsReady
        : false;
  const gated = (meta.group === 'oauth2' && !configured) || channelGated;

  const effectiveOn = gated ? false : toggle;
  const statusText = !meta.toggleKey
    ? '始终启用'
    : channelGated
      ? '通道未配置'
      : meta.group === 'oauth2' && !configured
        ? '未配置'
        : toggle
          ? '已启用'
          : '已停用';
  const statusClass =
    statusText === '已启用' || statusText === '始终启用'
      ? 'bg-emerald-50 text-emerald-600'
      : statusText === '已停用'
        ? 'bg-bg-secondary text-fg-muted'
        : 'bg-amber-50 text-amber-600';

  const callbackUrl = meta.callbackPath
    ? `${origin}${meta.callbackPath}`
    : meta.callbackPath ?? '';

  async function copyCallback() {
    if (!callbackUrl) return;
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMsg({ ok: false, text: '复制失败 请手动复制' });
    }
  }

  async function saveToggle(next: boolean) {
    if (!meta.toggleKey || !canEdit || savingToggle) return;
    const prev = toggle;
    setToggle(next);
    setSavingToggle(true);
    setMsg(null);
    try {
      const res = await fetch('/api/console/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [meta.toggleKey]: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setMsg({ ok: true, text: next ? '认证方式已启用' : '认证方式已停用' });
      router.refresh();
    } catch (err) {
      setToggle(prev);
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSavingToggle(false);
  }

  async function testConnection() {
    if (testing) return;
    setTesting(true);
    setMsg(null);
    try {
      const res = await fetch('/api/console/settings/ldap-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ldapUrl: values.ldapUrl ?? '',
          ldapBindDn: values.ldapBindDn ?? '',
          ldapBindPassword: values.ldapBindPassword ?? '',
          ldapBaseDn: values.ldapBaseDn ?? '',
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'LDAP 连接失败');
      setMsg({ ok: true, text: `LDAP 连接成功 耗时 ${data.latencyMs ?? 0} ms` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'LDAP 连接失败' });
    }
    setTesting(false);
  }

  async function saveFields() {
    if (fields.length === 0 || !canEdit || savingForm) return;
    const payload: Record<string, unknown> = {};
    const nextHasSecret = { ...hasSecret };
    const nextValues = { ...values };
    for (const field of fields) {
      const raw = values[field.key] ?? '';
      if (field.type === 'switch') {
        payload[field.key] = raw === 'true';
      } else if (field.secret) {
        // 密钥留空表示保留数据库原值 不提交
        if (raw.trim()) {
          payload[field.key] = raw.trim();
          nextHasSecret[field.key] = true;
          nextValues[field.key] = '';
        }
      } else {
        const trimmed = raw.trim();
        payload[field.key] = trimmed ? trimmed : null;
      }
    }
    if (Object.keys(payload).length === 0) {
      setMsg({ ok: false, text: '没有需要保存的修改' });
      return;
    }
    setSavingForm(true);
    setMsg(null);
    try {
      const res = await fetch('/api/console/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setHasSecret(nextHasSecret);
      setValues(nextValues);
      setMsg({ ok: true, text: '设置已保存' });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSavingForm(false);
  }

  return (
    <div className="space-y-5">
      <div className="anim-fade-in-down space-y-3">
        <Link
          href="/console/users/auth-providers"
          className="inline-flex items-center gap-1.5 text-xs text-fg-muted transition-all duration-200 hover:text-primary active:scale-95"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          身份认证
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <ProviderIcon providerKey={providerKey} className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold">{meta.title}</h1>
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass}`}>
                  {statusText}
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-fg-muted">{meta.description}</p>
            </div>
          </div>
        </div>
      </div>

      {!canEdit && (
        <p className="anim-fade-in flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <Info className="h-3.5 w-3.5 shrink-0" />
          当前账号没有修改设置的权限 以下内容仅供查看
        </p>
      )}

      {msg && (
        <p
          className={`anim-fade-in flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs ${
            msg.ok
              ? 'border-primary/20 bg-primary/5 text-primary'
              : 'border-red-200 bg-red-50 text-red-500'
          }`}
        >
          {msg.ok ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <XCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          {msg.text}
        </p>
      )}

      {showSetting && (
        <div className="anim-fade-in flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
          <button
            type="button"
            onClick={() => setTab('detail')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
              tab === 'detail' ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Info className="h-4 w-4" />
            详情
          </button>
          <button
            type="button"
            onClick={() => setTab('setting')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
              tab === 'setting' ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Settings2 className="h-4 w-4" />
            设置
          </button>
        </div>
      )}

      {tab === 'detail' && (
        <div key="detail" className="anim-fade-in space-y-4">
          <div className="rounded-xl border border-line bg-bg p-5 shadow-sm">
            <h2 className="text-sm font-semibold">说明</h2>
            <p className="mt-2 text-sm leading-relaxed text-fg-muted">{meta.description}</p>
            {meta.notes && meta.notes.length > 0 && (
              <ul className="mt-3 space-y-2">
                {meta.notes.map((note) => (
                  <li key={note} className="flex items-start gap-2 text-xs leading-relaxed text-fg-muted">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {meta.requireChannel && (
            <div className="rounded-xl border border-line bg-bg p-5 shadow-sm">
              <h2 className="text-sm font-semibold">通知通道</h2>
              <p className="mt-2 text-xs leading-relaxed text-fg-muted">
                {meta.requireChannel === 'mail'
                  ? mailReady
                    ? '邮件通道已就绪 可以开启邮箱验证码登录'
                    : '邮件通道尚未配置 请先在「设置 → 通知」中配置并开启邮件通道'
                  : smsReady
                    ? '短信通道已就绪 可以开启短信验证码登录'
                    : '短信通道尚未配置 请先在「设置 → 通知」中配置并开启短信通道'}
              </p>
              <Link
                href="/console/system/settings"
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-3 py-1.5 text-xs font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
              >
                <Settings2 className="h-3.5 w-3.5" />
                前往通知设置
              </Link>
            </div>
          )}

          {meta.applyUrl && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-5 shadow-sm">
              <h2 className="text-sm font-semibold">申请地址</h2>
              <p className="mt-1.5 text-xs text-fg-muted">
                前往第三方平台创建应用并获取 Client ID 与 Client Secret
              </p>
              <a
                href={meta.applyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex max-w-full items-center gap-1.5 break-all text-sm text-primary transition-opacity duration-200 hover:underline active:scale-[0.99]"
              >
                <ExternalLink className="h-4 w-4 shrink-0" />
                <span className="break-all">{meta.applyUrl}</span>
              </a>
            </div>
          )}

          {meta.callbackPath && (
            <div className="rounded-xl border border-line bg-bg p-5 shadow-sm">
              <h2 className="text-sm font-semibold">回调地址</h2>
              <p className="mt-1.5 text-xs text-fg-muted">
                在第三方平台创建应用时填写以下回调地址
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-bg-secondary/50 px-3 py-2 text-xs">
                  {callbackUrl}
                </code>
                <button
                  type="button"
                  onClick={copyCallback}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-3 py-2 text-xs font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? '已复制' : '复制'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'setting' && (
        <div key="setting" className="anim-fade-in space-y-4">
          {meta.toggleKey && (
            <div className="rounded-xl border border-line bg-bg p-5 shadow-sm">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">启用该认证方式</h2>
                  <p className="mt-1 text-xs leading-relaxed text-fg-muted">
                    {channelGated
                      ? '通知通道尚未就绪 配置并开启通道后才能启用'
                      : meta.group === 'oauth2' && !configured
                        ? '请先填写并保存完整凭据 保存后即可启用'
                        : toggle
                          ? '当前已启用 用户端会显示对应登录入口'
                          : '当前已停用 用户端不会显示对应登录入口'}
                  </p>
                </div>
                <Toggle
                  checked={effectiveOn}
                  onChange={(value) => saveToggle(value)}
                  disabled={!canEdit || savingToggle || gated}
                  label={meta.title}
                />
              </div>
            </div>
          )}

          {meta.applyUrl && (
            <div className="anim-fade-in-up rounded-xl border border-primary/20 bg-primary/5 px-4 py-3.5 shadow-sm">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs font-semibold">申请地址</span>
                <span className="text-xs text-fg-muted">前往第三方平台创建应用并获取凭据</span>
              </div>
              <a
                href={meta.applyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-flex max-w-full items-center gap-1.5 break-all text-sm text-primary transition-opacity duration-200 hover:underline active:scale-[0.99]"
              >
                <ExternalLink className="h-4 w-4 shrink-0" />
                <span className="break-all">{meta.applyUrl}</span>
              </a>
            </div>
          )}

          {fields.length > 0 && (
            <div className="rounded-xl border border-line bg-bg p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">参数配置</h2>
                {meta.callbackPath && (
                  <button
                    type="button"
                    onClick={copyCallback}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? '已复制回调地址' : '复制回调地址'}
                  </button>
                )}
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {fields.map((field) => {
                  if (field.type === 'switch') {
                    return (
                      <div
                        key={field.key}
                        className={`flex items-center justify-between gap-4 rounded-lg border border-line bg-bg-secondary/30 px-3 py-2.5 ${
                          field.half ? '' : 'sm:col-span-2'
                        }`}
                      >
                        <div className="min-w-0">
                          <label className="text-sm">{field.label}</label>
                          {field.hint && <p className="mt-0.5 text-xs text-fg-muted">{field.hint}</p>}
                        </div>
                        <Toggle
                          checked={values[field.key] === 'true'}
                          onChange={(value) =>
                            setValues((current) => ({
                              ...current,
                              [field.key]: value ? 'true' : 'false',
                            }))
                          }
                          disabled={!canEdit || savingForm}
                          label={field.label}
                        />
                      </div>
                    );
                  }
                  const selectOptions =
                    field.type === 'select'
                      ? field.optionsSource === 'roles'
                        ? [{ value: '', label: '使用注册默认角色' }, ...roleOptions]
                        : field.options ?? []
                      : [];
                  return (
                    <div
                      key={field.key}
                      className={`space-y-1.5 ${field.half ? '' : 'sm:col-span-2'}`}
                    >
                      <label className="text-sm text-fg-muted">{field.label}</label>
                      {field.type === 'select' ? (
                        <select
                          value={values[field.key] ?? ''}
                          onChange={(e) =>
                            setValues((current) => ({ ...current, [field.key]: e.target.value }))
                          }
                          disabled={!canEdit || savingForm}
                          className={inputClass}
                        >
                          {selectOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : field.secret ? (
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={values[field.key] ?? ''}
                          onChange={(e) =>
                            setValues((current) => ({ ...current, [field.key]: e.target.value }))
                          }
                          disabled={!canEdit || savingForm}
                          placeholder={
                            hasSecret[field.key]
                              ? '已设置 留空则保持不变'
                              : field.placeholder || '请输入'
                          }
                          className={inputClass}
                        />
                      ) : field.textarea ? (
                        <textarea
                          rows={3}
                          value={values[field.key] ?? ''}
                          onChange={(e) =>
                            setValues((current) => ({ ...current, [field.key]: e.target.value }))
                          }
                          disabled={!canEdit || savingForm}
                          placeholder={field.placeholder || '请输入'}
                          className={`${inputClass} resize-y`}
                        />
                      ) : (
                        <input
                          type="text"
                          value={values[field.key] ?? ''}
                          onChange={(e) =>
                            setValues((current) => ({ ...current, [field.key]: e.target.value }))
                          }
                          disabled={!canEdit || savingForm}
                          placeholder={field.placeholder || '请输入'}
                          className={inputClass}
                        />
                      )}
                      {field.secret && hasSecret[field.key] && (
                        <p className="text-xs text-emerald-600">密钥已设置 留空保存将保持不变</p>
                      )}
                      {field.hint && <p className="text-xs text-fg-muted">{field.hint}</p>}
                    </div>
                  );
                })}
              </div>
              {canEdit && (
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={saveFields}
                    disabled={savingForm}
                    className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
                  >
                    {savingForm ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {savingForm ? '保存中' : '保存设置'}
                  </button>
                  {providerKey === 'ldap' && (
                    <button
                      type="button"
                      onClick={testConnection}
                      disabled={testing || savingForm}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-3.5 py-2 text-sm font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
                    >
                      {testing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Zap className="h-4 w-4" />
                      )}
                      {testing ? '测试中' : '测试连接'}
                    </button>
                  )}
                  {meta.callbackPath && (
                    <p className="min-w-0 flex-1 truncate text-xs text-fg-muted">
                      回调地址 {callbackUrl}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {meta.notes && meta.notes.length > 0 && (
            <ul className="space-y-2 rounded-xl border border-line bg-bg-secondary/30 p-4">
              {meta.notes.map((note) => (
                <li key={note} className="flex items-start gap-2 text-xs leading-relaxed text-fg-muted">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
