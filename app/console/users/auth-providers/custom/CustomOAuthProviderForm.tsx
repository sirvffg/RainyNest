'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import Toggle from '@/components/admin/Toggle';
import ImageInput from '@/components/admin/ImageInput';

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60';

export interface CustomOAuthProviderFormValues {
  slug: string;
  displayName: string;
  description: string;
  logoUrl: string;
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string;
  scopeSeparator: string;
  userInfoMethod: 'header' | 'query' | 'form';
  userIdAttribute: string;
  emailAttribute: string;
  nameAttribute: string;
  avatarAttribute: string;
  proxyUrl: string;
  ignoreSsl: boolean;
  extraAuthParams: string;
  helpUrl: string;
  sortOrder: number;
}

const EMPTY_VALUES: CustomOAuthProviderFormValues = {
  slug: '',
  displayName: '',
  description: '',
  logoUrl: '',
  enabled: true,
  clientId: '',
  clientSecret: '',
  authorizationUrl: '',
  tokenUrl: '',
  userInfoUrl: '',
  scopes: 'openid profile email',
  scopeSeparator: ' ',
  userInfoMethod: 'header',
  userIdAttribute: 'sub',
  emailAttribute: 'email',
  nameAttribute: 'name',
  avatarAttribute: 'picture',
  proxyUrl: '',
  ignoreSsl: false,
  extraAuthParams: '',
  helpUrl: '',
  sortOrder: 0,
};

const USER_INFO_METHODS: Array<{ value: CustomOAuthProviderFormValues['userInfoMethod']; label: string }> = [
  { value: 'header', label: 'Authorization: Bearer（默认）' },
  { value: 'query', label: '查询参数 ?access_token=' },
  { value: 'form', label: 'POST 表单 access_token' },
];

interface FieldHint {
  hint?: string;
  placeholder?: string;
  half?: boolean;
}

function Field({
  label,
  hint,
  placeholder,
  half,
  children,
}: FieldHint & { label: string; children: React.ReactNode }) {
  return (
    <div className={`space-y-1.5 ${half ? '' : 'sm:col-span-2'}`}>
      <label className="text-sm text-fg-muted">{label}</label>
      {children}
      {hint && <p className="text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

export default function CustomOAuthProviderForm({
  mode,
  providerId,
  canEdit,
  initial,
  hasClientSecret = false,
}: {
  mode: 'create' | 'edit';
  providerId?: string;
  canEdit: boolean;
  initial?: Partial<CustomOAuthProviderFormValues>;
  hasClientSecret?: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<CustomOAuthProviderFormValues>({
    ...EMPTY_VALUES,
    ...initial,
    clientSecret: '',
  });
  const [secretSet, setSecretSet] = useState(hasClientSecret);
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [msg]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmDelete]);

  function set<K extends keyof CustomOAuthProviderFormValues>(
    key: K,
    value: CustomOAuthProviderFormValues[K]
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  const callbackUrl = `${origin}/api/auth/callback/${values.slug.trim().toLowerCase() || 'slug'}`;

  async function copyCallback() {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMsg({ ok: false, text: '复制失败 请手动复制' });
    }
  }

  async function handleSave() {
    if (!canEdit || saving) return;
    const trimmedSlug = values.slug.trim().toLowerCase();
    if (mode === 'create' && !trimmedSlug) {
      setMsg({ ok: false, text: '请填写提供方标识' });
      return;
    }
    if (!values.displayName.trim()) {
      setMsg({ ok: false, text: '请填写显示名称' });
      return;
    }
    if (!values.clientId.trim()) {
      setMsg({ ok: false, text: '请填写 Client ID' });
      return;
    }
    if (mode === 'create' && !values.clientSecret.trim()) {
      setMsg({ ok: false, text: '请填写 Client Secret' });
      return;
    }
    if (
      !values.authorizationUrl.trim() ||
      !values.tokenUrl.trim() ||
      !values.userInfoUrl.trim()
    ) {
      setMsg({ ok: false, text: '请填写授权地址 Token 地址与用户信息地址' });
      return;
    }
    if (!values.userIdAttribute.trim()) {
      setMsg({ ok: false, text: '请填写用户唯一标识属性' });
      return;
    }

    const payload: Record<string, unknown> = {
      displayName: values.displayName.trim(),
      description: values.description.trim() || null,
      logoUrl: values.logoUrl.trim() || null,
      enabled: values.enabled,
      clientId: values.clientId.trim(),
      authorizationUrl: values.authorizationUrl.trim(),
      tokenUrl: values.tokenUrl.trim(),
      userInfoUrl: values.userInfoUrl.trim(),
      scopes: values.scopes.trim() || 'openid profile email',
      scopeSeparator: values.scopeSeparator || ' ',
      userInfoMethod: values.userInfoMethod,
      userIdAttribute: values.userIdAttribute.trim(),
      emailAttribute: values.emailAttribute.trim() || null,
      nameAttribute: values.nameAttribute.trim() || null,
      avatarAttribute: values.avatarAttribute.trim() || null,
      proxyUrl: values.proxyUrl.trim() || null,
      ignoreSsl: values.ignoreSsl,
      extraAuthParams: values.extraAuthParams.trim() || null,
      helpUrl: values.helpUrl.trim() || null,
      sortOrder: Number.isFinite(values.sortOrder) ? Math.max(0, Math.trunc(values.sortOrder)) : 0,
    };
    if (mode === 'create') payload.slug = trimmedSlug;
    if (values.clientSecret.trim()) payload.clientSecret = values.clientSecret.trim();

    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch(
        mode === 'create' ? '/api/console/oauth-providers' : `/api/console/oauth-providers/${providerId}`,
        {
          method: mode === 'create' ? 'POST' : 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      if (values.clientSecret.trim()) {
        setSecretSet(true);
        set('clientSecret', '');
      }
      setMsg({ ok: true, text: mode === 'create' ? '自定义登录方式已创建' : '设置已保存' });
      router.refresh();
      if (mode === 'create') {
        const createdId = data?.provider?.id;
        setTimeout(() => {
          router.push(
            createdId
              ? `/console/users/auth-providers/custom/${createdId}`
              : '/console/users/auth-providers'
          );
        }, 500);
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!canEdit || deleting || !providerId) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      setMsg({ ok: false, text: '删除后该提供方的第三方绑定将一并清理 再次点击确认删除' });
      return;
    }
    setDeleting(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/console/oauth-providers/${providerId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '删除失败');
      router.push('/console/users/auth-providers');
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : '删除失败 请稍后重试' });
      setDeleting(false);
      setConfirmDelete(false);
    }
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
        <div>
          <h1 className="text-lg font-bold">
            {mode === 'create' ? '添加自定义 OAuth2 / OIDC 登录' : `配置 ${values.displayName || '自定义 OAuth2'}`}
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            可对接任意标准 OAuth2 / OIDC 身份提供方 保存后立即出现在登录页与身份认证列表
          </p>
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

      <div className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
        <h2 className="text-sm font-semibold">基本信息</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="显示名称" placeholder="例如 GitLab">
            <input
              type="text"
              value={values.displayName}
              onChange={(e) => set('displayName', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="例如 GitLab"
              className={inputClass}
            />
          </Field>
          <Field
            label="提供方标识"
            hint="用于回调地址 /api/auth/callback/{标识} 创建后不可修改"
          >
            <input
              type="text"
              value={values.slug}
              onChange={(e) => set('slug', e.target.value.toLowerCase())}
              disabled={!canEdit || saving || mode === 'edit'}
              placeholder="例如 gitlab"
              className={inputClass}
            />
          </Field>
          <Field label="描述" hint="展示在登录页按钮的提示与身份认证列表">
            <input
              type="text"
              value={values.description}
              onChange={(e) => set('description', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="使用 GitLab 账号登录"
              className={inputClass}
            />
          </Field>
          <Field
            label="图标地址"
            hint="留空使用默认地球图标 支持上传图片或填写 http(s) 地址 / 站内路径 上传后保存到 /uploads/login 目录 不限制原始像素 过大的图片会自动缩小压缩到 1MB 以内"
          >
            {canEdit ? (
              <ImageInput
                value={values.logoUrl}
                onChange={(value) => set('logoUrl', value)}
                placeholder="上传图标或输入图片地址"
                scene="login"
              />
            ) : (
              <input
                type="text"
                value={values.logoUrl}
                disabled
                placeholder="https://example.com/logo.svg"
                className={inputClass}
              />
            )}
          </Field>
          <Field
            label="帮助页地址"
            half
            placeholder="https://example.com/docs/login"
            hint="可选 配置说明或申请指引页面"
          >
            <input
              type="text"
              value={values.helpUrl}
              onChange={(e) => set('helpUrl', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="https://example.com/docs/login"
              className={inputClass}
            />
          </Field>
          <Field
            label="展示顺序"
            half
            hint="数字越小越靠前 默认 0"
            placeholder="0"
          >
            <input
              type="number"
              min={0}
              max={9999}
              value={values.sortOrder}
              onChange={(e) => set('sortOrder', Number(e.target.value) || 0)}
              disabled={!canEdit || saving}
              placeholder="0"
              className={inputClass}
            />
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-line bg-bg-secondary/30 px-3 py-2.5 sm:col-span-2">
            <div className="min-w-0">
              <label className="text-sm">启用该登录方式</label>
              <p className="mt-0.5 text-xs text-fg-muted">关闭后登录页不再显示入口 已绑定身份保留</p>
            </div>
            <Toggle
              checked={values.enabled}
              onChange={(value) => set('enabled', value)}
              disabled={!canEdit || saving}
              label="启用该登录方式"
            />
          </div>
          <div className="sm:col-span-2">
            <p className="text-sm text-fg-muted">回调地址</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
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
        </div>
      </div>

      <div className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm" style={{ animationDelay: '40ms' }}>
        <h2 className="text-sm font-semibold">OAuth2 参数</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Client ID">
            <input
              type="text"
              value={values.clientId}
              onChange={(e) => set('clientId', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="请输入 Client ID"
              className={inputClass}
            />
          </Field>
          <Field label="Client Secret">
            <input
              type="password"
              autoComplete="new-password"
              value={values.clientSecret}
              onChange={(e) => set('clientSecret', e.target.value)}
              disabled={!canEdit || saving}
              placeholder={secretSet ? '已设置 留空则保持不变' : '请输入 Client Secret'}
              className={inputClass}
            />
            {secretSet && <p className="text-xs text-emerald-600">密钥已设置 留空保存将保持不变</p>}
          </Field>
          <Field label="授权地址" placeholder="https://example.com/oauth/authorize">
            <input
              type="text"
              value={values.authorizationUrl}
              onChange={(e) => set('authorizationUrl', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="https://example.com/oauth/authorize"
              className={inputClass}
            />
          </Field>
          <Field label="Token 地址" placeholder="https://example.com/oauth/token">
            <input
              type="text"
              value={values.tokenUrl}
              onChange={(e) => set('tokenUrl', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="https://example.com/oauth/token"
              className={inputClass}
            />
          </Field>
          <Field label="用户信息地址" placeholder="https://example.com/oauth/userinfo">
            <input
              type="text"
              value={values.userInfoUrl}
              onChange={(e) => set('userInfoUrl', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="https://example.com/oauth/userinfo"
              className={inputClass}
            />
          </Field>
          <Field label="Scope" half placeholder="openid profile email">
            <input
              type="text"
              value={values.scopes}
              onChange={(e) => set('scopes', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="openid profile email"
              className={inputClass}
            />
          </Field>
          <Field label="Scope 分隔符" half hint="部分平台使用逗号分隔 默认空格">
            <input
              type="text"
              value={values.scopeSeparator}
              onChange={(e) => set('scopeSeparator', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="空格"
              className={inputClass}
            />
          </Field>
          <Field label="用户信息认证方式" half>
            <select
              value={values.userInfoMethod}
              onChange={(e) =>
                set('userInfoMethod', e.target.value as CustomOAuthProviderFormValues['userInfoMethod'])
              }
              disabled={!canEdit || saving}
              className={inputClass}
            >
              {USER_INFO_METHODS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="出站代理地址"
            half
            hint="可选 如 http://127.0.0.1:7890 仅对该提供方的换取 Token 与拉取用户信息生效"
            placeholder="http://127.0.0.1:7890"
          >
            <input
              type="text"
              value={values.proxyUrl}
              onChange={(e) => set('proxyUrl', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="http://127.0.0.1:7890"
              className={inputClass}
            />
          </Field>
          <Field
            label="授权附加参数"
            half
            hint="可选 如 prompt=consent&access_type=offline 或 JSON 对象 附加到授权地址"
            placeholder="prompt=consent"
          >
            <input
              type="text"
              value={values.extraAuthParams}
              onChange={(e) => set('extraAuthParams', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="prompt=consent"
              className={inputClass}
            />
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 sm:col-span-2">
            <div className="min-w-0">
              <label className="text-sm">忽略 SSL 证书校验</label>
              <p className="mt-0.5 text-xs text-fg-muted">
                仅内网自签名证书或代理抓包排查时开启 会降低连接安全性
              </p>
            </div>
            <Toggle
              checked={values.ignoreSsl}
              onChange={(value) => set('ignoreSsl', value)}
              disabled={!canEdit || saving}
              label="忽略 SSL 证书校验"
            />
          </div>
        </div>
      </div>

      <div className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm" style={{ animationDelay: '80ms' }}>
        <h2 className="text-sm font-semibold">用户信息字段映射</h2>
        <p className="mt-1 text-xs text-fg-muted">
          从用户信息响应 JSON 中读取对应字段 留空使用默认字段
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="用户唯一标识属性" half placeholder="sub" hint="必填 默认 sub">
            <input
              type="text"
              value={values.userIdAttribute}
              onChange={(e) => set('userIdAttribute', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="sub"
              className={inputClass}
            />
          </Field>
          <Field label="邮箱属性" half placeholder="email">
            <input
              type="text"
              value={values.emailAttribute}
              onChange={(e) => set('emailAttribute', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="email"
              className={inputClass}
            />
          </Field>
          <Field label="显示名属性" half placeholder="name">
            <input
              type="text"
              value={values.nameAttribute}
              onChange={(e) => set('nameAttribute', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="name"
              className={inputClass}
            />
          </Field>
          <Field label="头像属性" half placeholder="picture">
            <input
              type="text"
              value={values.avatarAttribute}
              onChange={(e) => set('avatarAttribute', e.target.value)}
              disabled={!canEdit || saving}
              placeholder="picture"
              className={inputClass}
            />
          </Field>
        </div>
      </div>

      {canEdit && (
        <div className="anim-fade-in-up flex flex-wrap items-center gap-3" style={{ animationDelay: '120ms' }}>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? '保存中' : mode === 'create' ? '创建提供方' : '保存设置'}
          </button>
          <Link
            href="/console/users/auth-providers"
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-3.5 py-2 text-sm font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
          >
            返回列表
          </Link>
          {mode === 'edit' && providerId && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className={`ml-auto inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-medium transition-all duration-200 active:scale-95 disabled:opacity-60 ${
                confirmDelete
                  ? 'border-red-300 bg-red-50 text-red-600'
                  : 'border-line bg-bg text-red-500 hover:border-red-300 hover:bg-red-50'
              }`}
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {deleting ? '删除中' : confirmDelete ? '再次点击确认删除' : '删除提供方'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
