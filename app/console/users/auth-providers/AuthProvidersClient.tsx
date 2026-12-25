'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronRight, Info, KeyRound, Settings2, XCircle } from 'lucide-react';
import Toggle from '@/components/admin/Toggle';
import {
  AUTH_PROVIDERS,
  type AuthProviderState,
  type AuthToggleKey,
  type OAuthProviderKey,
  type ProviderMeta,
} from './meta';
import { PROVIDER_ICONS } from './icons';

const SETTING_BTN =
  'inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95';

const GROUP_META: Array<{ key: ProviderMeta['group']; title: string; desc: string }> = [
  { key: 'form', title: '表单认证', desc: '账号密码、验证码与安全验证方式' },
  { key: 'oauth2', title: 'OAuth2 认证', desc: '使用第三方账号授权登录' },
];

export default function AuthProvidersClient({
  initial,
  canEdit,
}: {
  initial: AuthProviderState;
  canEdit: boolean;
}) {
  const [state, setState] = useState(initial);
  const [saving, setSaving] = useState<AuthToggleKey | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [msg]);

  async function updateToggle(key: AuthToggleKey, next: boolean) {
    if (!canEdit || saving) return;
    const prev = state.toggles[key];
    setSaving(key);
    setMsg(null);
    setState((current) => ({ ...current, toggles: { ...current.toggles, [key]: next } }));
    try {
      const res = await fetch('/api/console/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setMsg({ ok: true, text: next ? '认证方式已启用' : '认证方式已停用' });
    } catch (err) {
      setState((current) => ({ ...current, toggles: { ...current.toggles, [key]: prev } }));
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSaving(null);
  }

  let delayIndex = 0;

  return (
    <div className="space-y-6">
      <div className="anim-fade-in-down flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <KeyRound className="h-4 w-4" />
            </span>
            身份认证
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            站点所有登录方式的开关与配置都在这里集中管理 启用或停用后立即生效 已绑定的凭证会保留
          </p>
        </div>
      </div>

      {!canEdit && (
        <p className="anim-fade-in flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          <Info className="h-3.5 w-3.5 shrink-0" />
          当前账号没有修改设置的权限 以下开关与配置仅供查看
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

      {GROUP_META.map((group) => {
        const providers = AUTH_PROVIDERS.filter((item) => item.group === group.key);
        if (providers.length === 0) return null;
        return (
          <section key={group.key} className="anim-fade-in-up space-y-2.5 overflow-hidden">
            <div className="flex items-baseline justify-between gap-3 px-0.5">
              <h2 className="text-sm font-semibold">{group.title}</h2>
              <p className="text-xs text-fg-muted">{group.desc}</p>
            </div>
            <div className="overflow-hidden rounded-xl border border-line bg-bg shadow-sm">
              {providers.map((meta) => {
                const Icon = PROVIDER_ICONS[meta.key];
                const toggleKey = meta.toggleKey;
                const oauthKey = meta.group === 'oauth2' ? (meta.key as OAuthProviderKey) : null;
                const configured = oauthKey ? state.oauthConfigured[oauthKey] : true;
                const channelReady =
                  meta.requireChannel === 'mail'
                    ? state.mailReady
                    : meta.requireChannel === 'sms'
                      ? state.smsReady
                      : true;
                const toggleOn = toggleKey ? state.toggles[toggleKey] : true;
                const checked = oauthKey
                  ? configured && toggleOn
                  : meta.requireChannel
                    ? channelReady && toggleOn
                    : toggleOn;
                const switchDisabled =
                  !canEdit || saving !== null || !configured || !channelReady;
                const badge = !configured
                  ? '未配置'
                  : !channelReady
                    ? '通道未配置'
                    : null;
                const href = `/console/users/auth-providers/${meta.key}`;
                const rowDelay = delayIndex * 35;
                delayIndex += 1;
                return (
                  <div
                    key={meta.key}
                    className="anim-fade-in-up group flex items-center gap-3 border-b border-line px-4 py-3.5 transition-colors duration-200 last:border-b-0 hover:bg-bg-secondary/50"
                    style={{ animationDelay: `${rowDelay}ms` }}
                  >
                    <Link href={href} className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform duration-200 group-hover:scale-105">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium transition-colors duration-200 group-hover:text-primary">
                            {meta.key === 'oauth2' && state.oauth2Name !== 'OAuth2'
                              ? state.oauth2Name
                              : meta.title}
                          </span>
                          {badge && (
                            <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                              {badge}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-fg-muted">
                          {meta.description}
                        </span>
                      </span>
                    </Link>

                    <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                      {toggleKey ? (
                        <Toggle
                          checked={checked}
                          onChange={(value) => updateToggle(toggleKey, value)}
                          disabled={switchDisabled}
                          label={meta.title}
                        />
                      ) : (
                        <span className="hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-600 sm:inline">
                          始终启用
                        </span>
                      )}
                      <Link href={href} className={SETTING_BTN}>
                        <Settings2 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">设置</span>
                        <ChevronRight className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5 sm:hidden" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
