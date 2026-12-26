'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Save,
  Settings2,
  XCircle,
} from 'lucide-react';
import Toggle from '@/components/admin/Toggle';
import type { PluginAuthLoginField, PluginAuthProviderField } from '@rainynest/plugin-types';

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60';

export default function PluginAuthProviderDetailClient({
  slug,
  providerKey,
  title,
  description,
  logo,
  pluginName,
  group,
  supportsBinding,
  autoCreate,
  loginFields,
  fields,
  initialValues,
  initialHasSecret,
  initialEnabled,
  initialPriority,
  initialRequireTwoFactor,
  initialReady,
  canEdit,
}: {
  slug: string;
  providerKey: string;
  title: string;
  description: string | null;
  logo: string | null;
  pluginName: string;
  group: 'form' | 'oauth2';
  supportsBinding: boolean;
  autoCreate: boolean;
  loginFields: PluginAuthLoginField[];
  fields: PluginAuthProviderField[];
  initialValues: Record<string, string>;
  initialHasSecret: Record<string, boolean>;
  initialEnabled: boolean;
  initialPriority: number;
  initialRequireTwoFactor: boolean;
  initialReady: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initialValues);
  const [hasSecret, setHasSecret] = useState(initialHasSecret);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [ready, setReady] = useState(initialReady);
  const [priority, setPriority] = useState(String(initialPriority));
  const [requireTwoFactor, setRequireTwoFactor] = useState(initialRequireTwoFactor);
  const [savingToggle, setSavingToggle] = useState(false);
  const [savingTwoFactor, setSavingTwoFactor] = useState(false);
  const [savingForm, setSavingForm] = useState(false);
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

  const callbackUrl =
    group === 'oauth2' && origin
      ? `${origin}/api/auth/plugin/${slug}/${providerKey}/callback`
      : '';
  const id = `plugin:${slug}:${providerKey}`;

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

  function applyProviderResponse(data: {
    enabled?: boolean;
    ready?: boolean;
    priority?: number;
    requireTwoFactor?: boolean;
    values?: Record<string, string>;
    hasSecret?: Record<string, boolean>;
  }) {
    if (typeof data.enabled === 'boolean') setEnabled(data.enabled);
    if (typeof data.ready === 'boolean') setReady(data.ready);
    if (typeof data.priority === 'number') setPriority(String(data.priority));
    if (typeof data.requireTwoFactor === 'boolean') setRequireTwoFactor(data.requireTwoFactor);
    if (data.values) setValues(data.values);
    if (data.hasSecret) setHasSecret(data.hasSecret);
  }

  async function saveToggle(next: boolean) {
    if (!canEdit || savingToggle) return;
    const prev = enabled;
    setEnabled(next);
    setSavingToggle(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/console/plugin-auth-providers/${slug}/${providerKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      if (data?.provider) applyProviderResponse(data.provider);
      setMsg({ ok: true, text: next ? '登录方式已启用' : '登录方式已停用' });
      router.refresh();
    } catch (err) {
      setEnabled(prev);
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSavingToggle(false);
  }

  async function saveFields() {
    if (!canEdit || savingForm) return;
    const payload: Record<string, string | boolean> = {};
    for (const field of fields) {
      const raw = values[field.key] ?? '';
      if (field.type === 'switch') {
        payload[field.key] = raw === 'true';
      } else if (field.secret) {
        // 密钥留空表示保留旧值 不提交
        if (raw.trim()) payload[field.key] = raw.trim();
      } else {
        payload[field.key] = raw;
      }
    }
    setSavingForm(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/console/plugin-auth-providers/${slug}/${providerKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: payload, priority: Number(priority) || 0 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      if (data?.provider) applyProviderResponse(data.provider);
      setMsg({ ok: true, text: '设置已保存' });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSavingForm(false);
  }

  async function saveRequireTwoFactor(next: boolean) {
    if (!canEdit || savingTwoFactor) return;
    const prev = requireTwoFactor;
    setRequireTwoFactor(next);
    setSavingTwoFactor(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/console/plugin-auth-providers/${slug}/${providerKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requireTwoFactor: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      if (data?.provider) applyProviderResponse(data.provider);
      setMsg({ ok: true, text: next ? '已开启登录二次验证' : '已关闭登录二次验证' });
      router.refresh();
    } catch (err) {
      setRequireTwoFactor(prev);
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSavingTwoFactor(false);
  }

  const statusText = enabled ? '已启用' : ready ? '已停用' : '未配置完整';
  const statusClass = enabled
    ? 'bg-emerald-50 text-emerald-600'
    : ready
      ? 'bg-bg-secondary text-fg-muted'
      : 'bg-amber-50 text-amber-600';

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
            <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-primary">
              {logo ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={logo} alt="" className="h-6 w-6 rounded-full object-cover" />
              ) : (
                <Settings2 className="h-5 w-5" />
              )}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold">{title}</h1>
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass}`}>
                  {statusText}
                </span>
                <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                  {group === 'oauth2' ? 'OAuth2' : '表单'} · 插件 {pluginName}
                </span>
              </div>
              <p className="mt-1 text-xs text-fg-muted">
                {description || '由插件声明的登录方式 配置、启用与绑定由宿主统一管理'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Toggle
              checked={enabled}
              onChange={saveToggle}
              disabled={!canEdit || savingToggle !== false || !ready}
              label={title}
            />
            {canEdit && savingToggle ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : null}
          </div>
        </div>
      </div>

      {!canEdit && (
        <p className="anim-fade-in flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <Info className="h-3.5 w-3.5 shrink-0" />
          当前账号没有修改设置的权限 以下配置仅供查看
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

      {!ready && (
        <p className="anim-fade-in flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <Info className="h-3.5 w-3.5 shrink-0" />
          还有必填配置未填写 填写并保存后才能启用该登录方式
        </p>
      )}

      {callbackUrl && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-4 shadow-sm">
          <h2 className="text-sm font-semibold">回调地址</h2>
          <p className="mt-1 text-xs leading-relaxed text-fg-muted">
            在第三方平台填写的授权回调地址 由宿主统一接收后调用插件 exchange 换取用户资料
          </p>
          <div className="mt-3 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded border border-line bg-bg-secondary px-2.5 py-2 text-xs">
              {callbackUrl}
            </code>
            <button
              type="button"
              onClick={copyCallback}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-2.5 py-2 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              {copied ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
        </section>
      )}

      <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">登录方式配置</h2>
            <p className="mt-1 text-xs text-fg-muted">
              插件标识 <code className="rounded bg-bg-secondary px-1 py-0.5">{id}</code>
              {supportsBinding ? ' · 支持个人中心绑定' : ''}
              {autoCreate ? ' · 首次登录自动创建账号' : ''}
            </p>
          </div>
        </div>

        {fields.length === 0 ? (
          <p className="mt-3 rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs text-fg-muted">
            该登录方式没有需要填写的基础配置 由插件内置逻辑完成认证
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {fields.map((field) => (
              <div key={field.key} className="space-y-1.5">
                <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {field.label}
                  {field.required && <span className="text-[11px] text-red-500">必填</span>}
                  {field.secret && hasSecret[field.key] && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-600">
                      已设置
                    </span>
                  )}
                </label>
                {field.type === 'switch' ? (
                  <div className="flex items-center gap-3">
                    <Toggle
                      checked={values[field.key] === 'true'}
                      onChange={(next) =>
                        setValues((prev) => ({ ...prev, [field.key]: next ? 'true' : 'false' }))
                      }
                      disabled={!canEdit}
                      label={field.label}
                    />
                    <span className="text-xs text-fg-muted">
                      {values[field.key] === 'true' ? '已开启' : '已关闭'}
                    </span>
                  </div>
                ) : field.type === 'select' ? (
                  <select
                    value={values[field.key] ?? ''}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    disabled={!canEdit}
                    className={inputClass}
                  >
                    <option value="">请选择</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'textarea' ? (
                  <textarea
                    value={values[field.key] ?? ''}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    placeholder={field.placeholder}
                    rows={3}
                    disabled={!canEdit}
                    className={inputClass}
                  />
                ) : (
                  <input
                    type={field.type === 'password' ? 'password' : 'text'}
                    value={values[field.key] ?? ''}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    placeholder={
                      field.secret && hasSecret[field.key]
                        ? '已设置 留空保持不变'
                        : field.placeholder || field.label
                    }
                    disabled={!canEdit}
                    className={inputClass}
                  />
                )}
                {field.hint && <p className="text-xs text-fg-muted">{field.hint}</p>}
              </div>
            ))}

            <div className="space-y-1.5 border-t border-line pt-4">
              <label className="text-sm font-medium">显示优先级</label>
              <input
                type="number"
                min={0}
                max={9999}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                disabled={!canEdit}
                className={`${inputClass} max-w-[160px]`}
              />
              <p className="text-xs text-fg-muted">数字越小越靠前 相同优先级按插件加载顺序</p>
            </div>

            <button
              type="button"
              onClick={saveFields}
              disabled={!canEdit || savingForm}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingForm ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {savingForm ? '保存中...' : '保存设置'}
            </button>
          </div>
        )}
      </section>

      <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">登录二次验证</h2>
            <p className="mt-1 text-xs leading-relaxed text-fg-muted">
              仅在「设置 → 用户 → 登录」的登录双重验证总开关开启时生效 开启后使用该登录方式登录时需要再完成一次二次验证
              可使用已绑定的 Authenticator 验证器或邮箱 / 短信验证码 未配置任何可用验证方式时不强制校验
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Toggle
              checked={requireTwoFactor}
              onChange={saveRequireTwoFactor}
              disabled={!canEdit || savingTwoFactor !== false}
              label="登录二次验证"
            />
            {canEdit && savingTwoFactor ? (
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
            ) : (
              <span className="text-xs text-fg-muted">{requireTwoFactor ? '已开启' : '已关闭'}</span>
            )}
          </div>
        </div>
      </section>

      {group === 'form' && loginFields.length > 0 && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-4 shadow-sm">
          <h2 className="text-sm font-semibold">登录页 / 绑定页字段</h2>
          <p className="mt-1 text-xs leading-relaxed text-fg-muted">
            由插件在 index 中声明 用户在登录页或个人中心绑定页填写 宿主只把这些字段交给插件 verify 回调校验
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {loginFields.map((field) => (
              <span
                key={field.key}
                className="rounded-full border border-line bg-bg-secondary px-2.5 py-1 text-xs text-fg-muted"
              >
                {field.label}（{field.key}
                {field.type === 'password' ? ' · 密码' : ''}
                {field.required !== false ? ' · 必填' : ''}）
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
