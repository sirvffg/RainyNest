'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Chrome,
  Fingerprint,
  Github,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Server,
  Settings2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Toggle from '@/components/admin/Toggle';

export interface AuthProviderFlags {
  enablePasskey: boolean;
  enableAuthenticator: boolean;
  enableLdap: boolean;
  loginTwoFactorEnabled: boolean;
  mailEnabled: boolean;
  smsEnabled: boolean;
  githubConfigured: boolean;
  googleConfigured: boolean;
  wechatConfigured: boolean;
  oauth2Configured: boolean;
  oauth2Name: string;
  ldapUrl: string;
}

type ToggleKey = 'enablePasskey' | 'enableAuthenticator' | 'enableLdap' | 'loginTwoFactorEnabled';

const CARD =
  'anim-fade-in-up flex h-full flex-col justify-between gap-4 rounded-xl border border-line bg-bg p-5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md';

const LINK_BTN =
  'inline-flex items-center gap-1.5 rounded border border-line bg-bg px-3 py-1.5 text-xs font-medium text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95';

function CardShell({
  icon: Icon,
  title,
  description,
  badge,
  badgeClass,
  delay = 0,
  footer,
  extra,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  badge: string;
  badgeClass: string;
  delay?: number;
  footer?: React.ReactNode;
  extra?: React.ReactNode;
}) {
  return (
    <div className={CARD} style={{ animationDelay: `${delay}ms` }}>
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Icon className="h-5 w-5" />
            </span>
            <h3 className="text-sm font-semibold">{title}</h3>
          </div>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${badgeClass}`}>
            {badge}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-fg-muted">{description}</p>
        {extra}
      </div>
      {footer && <div className="flex items-center justify-between gap-2">{footer}</div>}
    </div>
  );
}

function SectionTitle({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="anim-fade-in-up space-y-1">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-xs text-fg-muted">{desc}</p>
    </div>
  );
}

export default function AuthProvidersClient({
  initial,
  canEdit,
}: {
  initial: AuthProviderFlags;
  canEdit: boolean;
}) {
  const [flags, setFlags] = useState(initial);
  const [saving, setSaving] = useState<ToggleKey | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [msg]);

  async function updateToggle(key: ToggleKey, next: boolean) {
    if (!canEdit || saving) return;
    const prev = flags[key];
    setSaving(key);
    setMsg(null);
    setFlags((current) => ({ ...current, [key]: next }));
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
      setFlags((current) => ({ ...current, [key]: prev }));
      setMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setSaving(null);
  }

  const toggleCards: Array<{
    key: ToggleKey;
    title: string;
    description: string;
    icon: LucideIcon;
    extra?: string;
  }> = [
    {
      key: 'enableAuthenticator',
      title: 'Authenticator 验证器',
      description:
        '使用 Google Authenticator 等验证器应用生成的一次性验证码登录 也可作为密码登录的双重验证方式 支持绑定多个验证器',
      icon: KeyRound,
    },
    {
      key: 'enablePasskey',
      title: '通行密钥',
      description:
        '使用 WebAuthn / Passkey（指纹、面容、安全密钥）登录 无需输入密码 需在 HTTPS 或 localhost 下使用',
      icon: Fingerprint,
    },
    {
      key: 'loginTwoFactorEnabled',
      title: '登录双重验证',
      description:
        '开启后密码或 LDAP 登录需要再输入 Authenticator 动态码 或邮箱 / 短信验证码 未配置可用通道时不生效',
      icon: ShieldCheck,
    },
  ];

  const oauthCards: Array<{
    title: string;
    description: string;
    icon: LucideIcon;
    configured: boolean;
  }> = [
    {
      title: 'GitHub',
      description: '使用 GitHub 账号 OAuth2 授权登录 仅允许已绑定的本地账号登录',
      icon: Github,
      configured: flags.githubConfigured,
    },
    {
      title: 'Google',
      description: '使用 Google 账号 OAuth2 授权登录 按邮箱匹配已存在的本地账号',
      icon: Chrome,
      configured: flags.googleConfigured,
    },
    {
      title: '微信',
      description: '使用微信开放平台网站应用 OAuth2 授权登录',
      icon: MessageCircle,
      configured: flags.wechatConfigured,
    },
    {
      title: flags.oauth2Name || 'OAuth2',
      description: '通用 OAuth2 登录 可对接任意标准 OAuth2 身份提供方',
      icon: Globe,
      configured: flags.oauth2Configured,
    },
  ];

  return (
    <div className="space-y-7">
      <div className="anim-fade-in-down flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <ShieldCheck className="h-5 w-5 text-primary" />
            身份认证
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            管理站点支持的登录与身份验证方式 启用或停用后立即生效 已绑定的凭证会保留
          </p>
        </div>
        <Link href="/console/system/settings" className={LINK_BTN}>
          <Settings2 className="h-3.5 w-3.5" />
          认证设置
        </Link>
      </div>

      {!canEdit && (
        <p className="anim-fade-in rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          当前账号没有修改设置的权限 以下开关仅供查看
        </p>
      )}

      {msg && (
        <p
          className={`anim-fade-in flex items-center gap-1.5 text-xs ${msg.ok ? 'text-primary' : 'text-red-500'}`}
        >
          {msg.ok && <CheckCircle2 className="h-3.5 w-3.5" />}
          {msg.text}
        </p>
      )}

      <section className="space-y-3">
        <SectionTitle title="基础认证" desc="不依赖第三方服务的基础登录方式" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <CardShell
            icon={Lock}
            title="密码登录"
            description="使用用户名或邮箱与密码登录 作为站点基础登录方式始终可用"
            badge="始终启用"
            badgeClass="bg-emerald-50 text-emerald-600"
            delay={0}
            footer={<span className="text-[11px] text-fg-muted">本地账号密码认证</span>}
          />
          <CardShell
            icon={Mail}
            title="邮箱验证码"
            description="使用邮箱验证码快捷登录 需要先在通知设置中配置可用的邮件通道"
            badge={flags.mailEnabled ? '已就绪' : '通道未配置'}
            badgeClass={
              flags.mailEnabled ? 'bg-emerald-50 text-emerald-600' : 'bg-bg-secondary text-fg-muted'
            }
            delay={40}
            footer={
              <>
                <span className="text-[11px] text-fg-muted">随邮件通道配置生效</span>
                <Link href="/console/system/settings" className={LINK_BTN}>
                  <Settings2 className="h-3.5 w-3.5" />
                  配置
                </Link>
              </>
            }
          />
          <CardShell
            icon={Smartphone}
            title="短信验证码"
            description="使用手机短信验证码快捷登录 需要先在通知设置中配置可用的短信通道"
            badge={flags.smsEnabled ? '已就绪' : '通道未配置'}
            badgeClass={
              flags.smsEnabled ? 'bg-emerald-50 text-emerald-600' : 'bg-bg-secondary text-fg-muted'
            }
            delay={80}
            footer={
              <>
                <span className="text-[11px] text-fg-muted">随短信通道配置生效</span>
                <Link href="/console/system/settings" className={LINK_BTN}>
                  <Settings2 className="h-3.5 w-3.5" />
                  配置
                </Link>
              </>
            }
          />
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle title="安全验证" desc="增强登录安全性的验证方式与二次验证" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {toggleCards.map((card, index) => {
            const enabled = flags[card.key];
            return (
              <CardShell
                key={card.key}
                icon={card.icon}
                title={card.title}
                description={card.description}
                badge={enabled ? '已启用' : '已停用'}
                badgeClass={
                  enabled ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
                }
                delay={index * 60}
                footer={
                  <>
                    <span className="text-[11px] text-fg-muted">
                      {saving === card.key
                        ? '保存中...'
                        : enabled
                          ? '用户端已显示对应入口'
                          : '用户端不会显示对应入口'}
                    </span>
                    <Toggle
                      checked={enabled}
                      onChange={(value) => updateToggle(card.key, value)}
                      disabled={!canEdit || saving !== null}
                      label={card.title}
                    />
                  </>
                }
              />
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <SectionTitle title="企业认证" desc="通过目录服务或第三方 OAuth2 身份提供方登录" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <CardShell
            icon={Server}
            title="LDAP 认证"
            description="使用目录服务账号密码登录 可在个人中心绑定 LDAP 账号"
            badge={flags.enableLdap ? '已启用' : '已停用'}
            badgeClass={
              flags.enableLdap ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
            }
            delay={0}
            extra={
              <p className="truncate rounded border border-line bg-bg-secondary/40 px-2 py-1 text-[11px] text-fg-muted">
                {flags.enableLdap
                  ? flags.ldapUrl || '尚未填写 LDAP 服务器地址'
                  : 'LDAP 登录入口当前未在登录页显示'}
              </p>
            }
            footer={
              <>
                <Link href="/console/system/settings" className={LINK_BTN}>
                  <Settings2 className="h-3.5 w-3.5" />
                  配置 LDAP
                </Link>
                <Toggle
                  checked={flags.enableLdap}
                  onChange={(value) => updateToggle('enableLdap', value)}
                  disabled={!canEdit || saving !== null}
                  label="LDAP 认证"
                />
              </>
            }
          />
          {oauthCards.map((card, index) => (
            <CardShell
              key={card.title}
              icon={card.icon}
              title={card.title}
              description={card.description}
              badge={card.configured ? '已配置' : '未配置'}
              badgeClass={
                card.configured ? 'bg-emerald-50 text-emerald-600' : 'bg-bg-secondary text-fg-muted'
              }
              delay={(index + 1) * 60}
              footer={
                <>
                  <span className="text-[11px] text-fg-muted">
                    {card.configured ? '登录页已显示对应入口' : '填写凭据后自动启用'}
                  </span>
                  <Link href="/console/system/settings" className={LINK_BTN}>
                    <Settings2 className="h-3.5 w-3.5" />
                    配置
                  </Link>
                </>
              }
            />
          ))}
        </div>
      </section>
    </div>
  );
}
