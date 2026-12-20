'use client';

// components/uc/UcProfile.tsx — 个人中心「我的」：详情 / 通知配置 / 登录设备
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AtSign,
  BellRing,
  CircleUserRound,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  MonitorSmartphone,
  Save,
  ShieldCheck,
  Smartphone,
  User,
  UserRound,
} from 'lucide-react';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';

interface ProfileData {
  username: string;
  displayName: string;
  email: string;
  phone: string | null;
  phoneVerified: string | null;
  bio: string | null;
  avatar: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  roles: string[];
}

interface SessionItem {
  id: string;
  device: string | null;
  ip: string | null;
  userAgent: string | null;
  lastActiveAt: string;
  expiresAt: string;
  current: boolean;
}

interface NotifyTypeDef {
  key: string;
  label: string;
  description: string;
  group: string;
  /** 该类型支持的渠道，缺省视为全部支持 */
  channels?: ChannelKey[];
}

type ChannelKey = 'inApp' | 'email' | 'sms';
type Prefs = Record<string, Record<ChannelKey, boolean>>;

const INPUT_CLS =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20';
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded bg-primary px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_OUTLINE =
  'inline-flex items-center justify-center gap-2 rounded border border-line bg-bg px-4 py-2 text-sm font-medium transition-all duration-200 hover:border-primary hover:text-primary active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';

const TABS = [
  { key: 'detail', label: '详情' },
  { key: 'notify', label: '通知配置' },
  { key: 'devices', label: '登录设备' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function fmtDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

export default function UcProfile() {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('detail');
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);

  // 资料编辑
  const [editOpen, setEditOpen] = useState(false);
  const [info, setInfo] = useState({ displayName: '', email: '', bio: '', avatar: '' });
  const [infoSaving, setInfoSaving] = useState(false);
  const [infoMsg, setInfoMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 密码
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 手机号
  const [phoneForm, setPhoneForm] = useState({ phone: '', code: '' });
  const [phoneSending, setPhoneSending] = useState(false);
  const [phoneSaving, setPhoneSaving] = useState(false);
  const [phoneCountdown, setPhoneCountdown] = useState(0);
  const [phoneMsg, setPhoneMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 用户名
  const [nameForm, setNameForm] = useState({ username: '', password: '' });
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMsg, setNameMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 登录设备
  const [sessions, setSessions] = useState<SessionItem[] | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [sessionMsg, setSessionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [revokeOthersOpen, setRevokeOthersOpen] = useState(false);

  // 通知偏好
  const [prefTypes, setPrefTypes] = useState<NotifyTypeDef[]>([]);
  const [prefChannels, setPrefChannels] = useState<{ key: ChannelKey; label: string }[]>([]);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [savingCell, setSavingCell] = useState<string | null>(null);
  const [prefsMsg, setPrefsMsg] = useState('');

  useEffect(() => {
    fetch('/api/profile')
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as ProfileData;
        setProfile(data);
        setInfo({
          displayName: data.displayName || '',
          email: data.email || '',
          bio: data.bio || '',
          avatar: data.avatar || '',
        });
        setPhoneForm({ phone: data.phone || '', code: '' });
      })
      .catch(() => {
        window.location.href = '/signin?redirect=/uc/profile';
      })
      .finally(() => setLoading(false));

    fetch('/api/profile/sessions')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setSessions(Array.isArray(data?.list) ? data.list : []))
      .catch(() => setSessions([]));
  }, []);

  useEffect(() => {
    if (tab !== 'notify' || prefs) return;
    setPrefsLoading(true);
    fetch('/api/uc/notification-preferences')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.prefs) {
          setPrefs(data.prefs);
          setPrefTypes(Array.isArray(data.types) ? data.types : []);
          setPrefChannels(Array.isArray(data.channels) ? data.channels : []);
        }
      })
      .catch(() => {})
      .finally(() => setPrefsLoading(false));
  }, [tab, prefs]);

  useEffect(() => {
    if (phoneCountdown <= 0) return;
    const timer = setTimeout(() => setPhoneCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [phoneCountdown]);

  async function saveInfo(e: React.FormEvent) {
    e.preventDefault();
    if (infoSaving) return;
    setInfoMsg(null);
    setInfoSaving(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: info.displayName,
          email: info.email,
          bio: info.bio || null,
          avatar: info.avatar || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setProfile((p) =>
        p
          ? {
              ...p,
              displayName: info.displayName,
              email: info.email,
              bio: info.bio || null,
              avatar: info.avatar || null,
            }
          : p
      );
      setInfoMsg({ ok: true, text: '资料已保存' });
      setEditOpen(false);
      router.refresh();
    } catch (err) {
      setInfoMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setInfoSaving(false);
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pwdSaving) return;
    setPwdMsg(null);
    if (pwd.next !== pwd.confirm) {
      setPwdMsg({ ok: false, text: '两次输入的新密码不一致' });
      return;
    }
    setPwdSaving(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwd.current, newPassword: pwd.next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '修改失败');
      setPwdMsg({ ok: true, text: '密码已修改' });
      setPwd({ current: '', next: '', confirm: '' });
      setPwdOpen(false);
    } catch (err) {
      setPwdMsg({ ok: false, text: err instanceof Error ? err.message : '修改失败 请稍后重试' });
    }
    setPwdSaving(false);
  }

  async function sendPhoneCode() {
    if (phoneSending || phoneCountdown > 0) return;
    setPhoneMsg(null);
    setPhoneSending(true);
    try {
      const res = await fetch('/api/profile/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneForm.phone }),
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

  async function savePhone(e: React.FormEvent) {
    e.preventDefault();
    if (phoneSaving) return;
    setPhoneMsg(null);
    setPhoneSaving(true);
    try {
      const res = await fetch('/api/profile/phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneForm.phone, code: phoneForm.code }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setProfile((p) =>
        p ? { ...p, phone: data.phone, phoneVerified: new Date().toISOString() } : p
      );
      setPhoneForm((f) => ({ ...f, code: '' }));
      setPhoneMsg({ ok: true, text: '手机号已绑定 之后可以接收短信通知' });
    } catch (err) {
      setPhoneMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setPhoneSaving(false);
  }

  async function saveUsername(e: React.FormEvent) {
    e.preventDefault();
    if (nameSaving) return;
    setNameMsg(null);
    setNameSaving(true);
    try {
      const res = await fetch('/api/profile/username', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: nameForm.username.trim(), password: nameForm.password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '修改失败');
      setNameMsg({ ok: true, text: '用户名已更新' });
      setProfile((p) => (p ? { ...p, username: data.username || p.username } : p));
      setNameForm({ username: '', password: '' });
      router.refresh();
    } catch (err) {
      setNameMsg({ ok: false, text: err instanceof Error ? err.message : '修改失败 请稍后重试' });
    }
    setNameSaving(false);
  }

  async function revokeSession(session: SessionItem) {
    if (revoking) return;
    setRevoking(session.id);
    setSessionMsg(null);
    try {
      const res = await fetch('/api/profile/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: session.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '下线失败');
      setSessions((list) => (list ? list.filter((item) => item.id !== session.id) : list));
      setSessionMsg({ ok: true, text: '该设备已下线' });
    } catch (err) {
      setSessionMsg({ ok: false, text: err instanceof Error ? err.message : '下线失败 请稍后重试' });
    }
    setRevoking(null);
  }

  async function revokeOthers() {
    setRevokeOthersOpen(false);
    setSessionMsg(null);
    try {
      const res = await fetch('/api/profile/sessions', { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '下线失败');
      setSessions((list) => (list ? list.filter((item) => item.current) : list));
      setSessionMsg({ ok: true, text: '其他设备已全部下线' });
    } catch (err) {
      setSessionMsg({ ok: false, text: err instanceof Error ? err.message : '下线失败 请稍后重试' });
    }
  }

  async function togglePref(type: string, channel: ChannelKey) {
    if (!prefs || savingCell) return;
    const cell = `${type}:${channel}`;
    const next: Prefs = JSON.parse(JSON.stringify(prefs));
    next[type][channel] = !next[type][channel];
    setPrefs(next);
    setSavingCell(cell);
    setPrefsMsg('');
    try {
      const res = await fetch('/api/uc/notification-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs: next }),
      });
      if (!res.ok) throw new Error();
      setPrefsMsg('已保存');
    } catch {
      // 保存失败回滚这一格
      setPrefs((prev) => {
        if (!prev) return prev;
        const rollback: Prefs = JSON.parse(JSON.stringify(prev));
        rollback[type][channel] = !rollback[type][channel];
        return rollback;
      });
      setPrefsMsg('保存失败 请重试');
    }
    setSavingCell(null);
  }

  const otherSessions = useMemo(
    () => (sessions || []).filter((item) => !item.current),
    [sessions]
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-28" />
        <div className="skeleton h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 头部 */}
      <div className="anim-fade-in-up flex flex-wrap items-center gap-4 rounded-xl border border-line bg-bg p-6 shadow-sm">
        {profile?.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.avatar}
            alt=""
            className="h-16 w-16 rounded-full border border-line object-cover"
          />
        ) : (
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CircleUserRound className="h-8 w-8" strokeWidth={1.5} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold">{profile?.displayName}</h1>
          <p className="truncate text-sm text-fg-muted">@{profile?.username}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {profile?.roles.map((role) => (
              <span
                key={role}
                className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
              >
                {role}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setInfoMsg(null);
              setEditOpen(true);
            }}
            className={BTN_OUTLINE}
          >
            <User className="h-4 w-4" />
            编辑资料
          </button>
          <button
            type="button"
            onClick={() => {
              setPwdMsg(null);
              setPwdOpen(true);
            }}
            className={BTN_PRIMARY}
          >
            <KeyRound className="h-4 w-4" />
            修改密码
          </button>
        </div>
      </div>

      <p className="anim-fade-in text-center text-xs text-fg-muted">
        注册于 {fmtDate(profile?.createdAt)} · 最近登录 {fmtDate(profile?.lastLoginAt)}
      </p>

      {/* 标签页 */}
      <div className="anim-fade-in-up flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`relative shrink-0 px-3.5 py-2.5 text-sm transition-colors duration-200 active:scale-95 ${
                active ? 'font-medium text-primary' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {item.label}
              {active && (
                <span className="anim-fade-in absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
              )}
            </button>
          );
        })}
      </div>

      {tab === 'detail' && (
        <div className="space-y-5">
          {/* 详情 */}
          <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <UserRound className="h-4 w-4 text-primary" />
              账号信息
            </h2>
            <dl className="divide-y divide-line text-sm">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-fg-muted">显示名称</dt>
                <dd className="truncate">{profile?.displayName || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-fg-muted">用户名</dt>
                <dd className="truncate">@{profile?.username}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-fg-muted">电子邮箱</dt>
                <dd className="truncate">{profile?.email || '未设置'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-fg-muted">角色</dt>
                <dd className="truncate">{profile?.roles.join(' / ') || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">个人简介</dt>
                <dd className="truncate text-right">{profile?.bio || '—'}</dd>
              </div>
            </dl>
          </section>

          {/* 手机号 */}
          <form
            onSubmit={savePhone}
            className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm"
            style={{ animationDelay: '0.05s' }}
          >
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Smartphone className="h-4 w-4 text-primary" />
              手机号
            </h2>
            <p className="mb-3 text-xs leading-relaxed text-fg-muted">
              {profile?.phone
                ? `当前绑定 ${profile.phone}${profile.phoneVerified ? ' 已验证' : ''} 更换需要重新验证`
                : '绑定手机号后 评论审核与回复通知可以同时发短信给你'}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="tel"
                value={phoneForm.phone}
                onChange={(e) => setPhoneForm({ ...phoneForm, phone: e.target.value })}
                placeholder="手机号 如 13800138000"
                required
                className={INPUT_CLS}
              />
              <div className="flex gap-2">
                <input
                  value={phoneForm.code}
                  onChange={(e) => setPhoneForm({ ...phoneForm, code: e.target.value })}
                  placeholder="短信验证码"
                  inputMode="numeric"
                  maxLength={6}
                  className={INPUT_CLS}
                />
                <button
                  type="button"
                  onClick={sendPhoneCode}
                  disabled={phoneSending || phoneCountdown > 0}
                  className="shrink-0 whitespace-nowrap rounded border border-line px-3 py-2 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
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
            <button type="submit" disabled={phoneSaving} className={`${BTN_PRIMARY} mt-3`}>
              <Save className="h-4 w-4" />
              {phoneSaving ? '保存中...' : '保存手机号'}
            </button>
          </form>

          {/* 用户名 */}
          <form
            onSubmit={saveUsername}
            className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm"
            style={{ animationDelay: '0.1s' }}
          >
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <AtSign className="h-4 w-4 text-primary" />
              修改用户名
            </h2>
            <p className="mb-3 text-xs leading-relaxed text-fg-muted">
              当前 @{profile?.username} 修改后旧用户名会被保留 其他人无法再注册 与登录名同步生效
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                value={nameForm.username}
                onChange={(e) => setNameForm({ ...nameForm, username: e.target.value })}
                placeholder="新的用户名 3-32 位"
                minLength={3}
                maxLength={32}
                required
                className={INPUT_CLS}
              />
              <input
                type="password"
                value={nameForm.password}
                onChange={(e) => setNameForm({ ...nameForm, password: e.target.value })}
                placeholder="当前密码 用于确认"
                required
                className={INPUT_CLS}
              />
            </div>
            {nameMsg && (
              <p className={`mt-2 text-xs anim-fade-in ${nameMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                {nameMsg.text}
              </p>
            )}
            <button type="submit" disabled={nameSaving} className={`${BTN_PRIMARY} mt-3`}>
              <AtSign className="h-4 w-4" />
              {nameSaving ? '更新中...' : '更新用户名'}
            </button>
          </form>
        </div>
      )}

      {tab === 'notify' && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BellRing className="h-4 w-4 text-primary" />
            通知配置
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">
            按通知类型分别控制站内消息、邮件与短信。站点的发信总开关与评论通知开关仍然生效。
          </p>

          {prefsLoading || !prefs ? (
            <div className="mt-4 space-y-2">
              <div className="skeleton h-10" />
              <div className="skeleton h-10" />
              <div className="skeleton h-10" />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-fg-muted">
                    <th className="py-2.5 pr-3 font-medium">通知类型</th>
                    {prefChannels.map((channel) => (
                      <th key={channel.key} className="px-2 py-2.5 text-center font-medium">
                        {channel.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {prefTypes.map((type) => (
                    <tr key={type.key} className="transition-colors duration-150 hover:bg-bg-secondary/50">
                      <td className="py-3 pr-3">
                        <p className="font-medium">{type.label}</p>
                        <p className="mt-0.5 text-xs text-fg-muted">{type.description}</p>
                      </td>
                      {prefChannels.map((channel) => {
                        const supported = !type.channels || type.channels.includes(channel.key);
                        if (!supported) {
                          return (
                            <td key={channel.key} className="px-2 py-3 text-center text-fg-muted/40">
                              —
                            </td>
                          );
                        }
                        const checked = prefs[type.key]?.[channel.key] ?? true;
                        const loadingCell = savingCell === `${type.key}:${channel.key}`;
                        return (
                          <td key={channel.key} className="px-2 py-3 text-center">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-label={`${type.label} ${channel.label}`}
                              disabled={!!savingCell}
                              onClick={() => togglePref(type.key, channel.key)}
                              className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200 active:scale-95 disabled:cursor-not-allowed ${
                                checked ? 'bg-primary' : 'bg-slate-300'
                              }`}
                            >
                              {loadingCell ? (
                                <Loader2 className="mx-auto h-3 w-3 animate-spin text-white" />
                              ) : (
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform duration-200 ${
                                    checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
                                  }`}
                                />
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {prefsMsg && <p className="mt-3 text-xs text-fg-muted anim-fade-in">{prefsMsg}</p>}
        </section>
      )}

      {tab === 'devices' && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <MonitorSmartphone className="h-4 w-4 text-primary" />
              登录设备
            </h2>
            {otherSessions.length > 0 && (
              <button type="button" onClick={() => setRevokeOthersOpen(true)} className={BTN_OUTLINE}>
                <LogOut className="h-4 w-4" />
                下线其他设备
              </button>
            )}
          </div>

          {sessions === null ? (
            <div className="mt-4 space-y-2">
              <div className="skeleton h-14" />
              <div className="skeleton h-14" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="mt-4 text-sm text-fg-muted">暂无登录设备记录</p>
          ) : (
            <div className="mt-2 divide-y divide-line">
              {sessions.map((item) => (
                <div key={item.id} className="flex items-center gap-3 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-fg-muted">
                    <MonitorSmartphone className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{item.device || '未知设备'}</span>
                      {item.current && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                          当前设备
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-fg-muted">
                      {item.ip || '未知 IP'} · 最近活跃 {fmtDate(item.lastActiveAt)}
                    </p>
                    {item.userAgent && (
                      <p className="mt-0.5 truncate text-[11px] text-fg-muted/70" title={item.userAgent}>
                        {item.userAgent}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={item.current || revoking !== null}
                    onClick={() => revokeSession(item)}
                    title={item.current ? '当前设备不可下线' : '下线该设备'}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-red-300 hover:text-red-500 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {revoking === item.id ? '下线中' : '下线'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {sessionMsg && (
            <p className={`mt-3 text-xs anim-fade-in ${sessionMsg.ok ? 'text-primary' : 'text-red-500'}`}>
              {sessionMsg.text}
            </p>
          )}
        </section>
      )}

      {/* 编辑资料弹窗 */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑资料"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditOpen(false)} className={BTN_OUTLINE}>
              取消
            </button>
            <button type="submit" form="uc-profile-form" disabled={infoSaving} className={BTN_PRIMARY}>
              {infoSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {infoSaving ? '保存中...' : '保存'}
            </button>
          </div>
        }
      >
        <form id="uc-profile-form" onSubmit={saveInfo} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">显示名称</label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
              <input
                value={info.displayName}
                onChange={(e) => setInfo({ ...info, displayName: e.target.value })}
                placeholder="昵称"
                required
                maxLength={30}
                className={`${INPUT_CLS} pl-9`}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">电子邮箱</label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
              <input
                type="email"
                value={info.email}
                onChange={(e) => setInfo({ ...info, email: e.target.value })}
                placeholder="邮箱"
                required
                className={`${INPUT_CLS} pl-9`}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">头像链接</label>
            <input
              value={info.avatar}
              onChange={(e) => setInfo({ ...info, avatar: e.target.value })}
              placeholder="头像图片链接（选填）"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">个人简介</label>
            <textarea
              value={info.bio}
              onChange={(e) => setInfo({ ...info, bio: e.target.value })}
              placeholder="个人简介（选填 最多 200 字）"
              rows={3}
              maxLength={200}
              className={`${INPUT_CLS} resize-none`}
            />
          </div>
          {infoMsg && (
            <p className={`text-xs anim-fade-in ${infoMsg.ok ? 'text-primary' : 'text-red-500'}`}>
              {infoMsg.text}
            </p>
          )}
        </form>
      </Modal>

      {/* 修改密码弹窗 */}
      <Modal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="修改密码"
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPwdOpen(false)} className={BTN_OUTLINE}>
              取消
            </button>
            <button type="submit" form="uc-password-form" disabled={pwdSaving} className={BTN_PRIMARY}>
              {pwdSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              {pwdSaving ? '提交中...' : '确认修改'}
            </button>
          </div>
        }
      >
        <form id="uc-password-form" onSubmit={savePassword} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">当前密码</label>
            <input
              type="password"
              value={pwd.current}
              onChange={(e) => setPwd({ ...pwd, current: e.target.value })}
              placeholder="当前密码"
              required
              autoComplete="current-password"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">新密码</label>
            <input
              type="password"
              value={pwd.next}
              onChange={(e) => setPwd({ ...pwd, next: e.target.value })}
              placeholder="新密码（至少 6 位）"
              required
              minLength={6}
              autoComplete="new-password"
              className={INPUT_CLS}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-fg-muted">确认新密码</label>
            <input
              type="password"
              value={pwd.confirm}
              onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })}
              placeholder="再次输入新密码"
              required
              minLength={6}
              autoComplete="new-password"
              className={INPUT_CLS}
            />
          </div>
          {pwdMsg && (
            <p className={`text-xs anim-fade-in ${pwdMsg.ok ? 'text-primary' : 'text-red-500'}`}>
              {pwdMsg.text}
            </p>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={revokeOthersOpen}
        title="下线其他设备"
        message="确定下线除当前设备外的所有登录会话吗？"
        confirmText="确认下线"
        onConfirm={revokeOthers}
        onCancel={() => setRevokeOthersOpen(false)}
      />
    </div>
  );
}
