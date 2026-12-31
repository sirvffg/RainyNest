'use client';

// components/uc/UcProfile.tsx — 个人中心「我的」：详情 / 通知配置 / 登录设备
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AtSign,
  BellRing,
  CircleUserRound,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  UserRound,
} from 'lucide-react';
import { startRegistration } from '@simplewebauthn/browser';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import ImageInput from '@/components/admin/ImageInput';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';

interface ProfileData {
  username: string;
  displayName: string;
  email: string;
  emailVerified: string | null;
  phone: string | null;
  phoneVerified: string | null;
  status: string;
  bio: string | null;
  avatar: string | null;
  /** 实际展示头像：未配置头像时为已绑定第三方账号的头像 */
  displayAvatar?: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  roles: string[];
  isSuperAdmin: boolean;
  /** 站长账号：名字旁展示站长标识 */
  siteOwner?: boolean;
}

interface SessionItem {
  id: string;
  device: string | null;
  ip: string | null;
  userAgent: string | null;
  loginMethod: string | null;
  lastActiveAt: string;
  expiresAt: string;
  /** 会话剩余有效天数（服务端计算，不足一天按一天） */
  remainingDays?: number;
  /** 登录 IP 归属地，如「中国 江苏省 苏州市 · 电信」 */
  location?: string | null;
  current: boolean;
}

const LOGIN_METHOD_BASE: Record<string, string> = {
  password: '密码登录',
  ldap: 'LDAP 登录',
  'email-code': '邮箱验证码',
  'sms-code': '短信验证码',
  authenticator: 'Authenticator 验证码',
  passkey: '通行密钥',
  credentials: '密码登录',
  github: 'GitHub',
  google: 'Google',
  wechat: '微信',
  oauth2: 'OAuth2 登录',
  'wechat-mp': '微信公众号',
  wecom: '企业微信',
  'wecom-third': '企业微信第三方',
  qq: 'QQ',
  dingtalk: '钉钉',
  feishu: '飞书',
  baidu: '百度',
  weibo: '微博',
  aliyun: '阿里云',
};

const LOGIN_METHOD_2FA: Record<string, string> = {
  authenticator: '验证器',
  email: '邮箱验证码',
  sms: '短信验证码',
};

/** 把登录方式编码转为展示文案（自定义 OAuth2 提供方按名称展示） */
function formatLoginMethod(
  method: string | null | undefined,
  oauthNames?: Record<string, string>
): string {
  if (!method) return '';
  const [base, second] = method.split('+');
  const label = LOGIN_METHOD_BASE[base] || oauthNames?.[base] || base;
  if (second && LOGIN_METHOD_2FA[second]) return `${label} + ${LOGIN_METHOD_2FA[second]}`;
  return label;
}

interface PasskeyItem {
  id: string;
  name: string | null;
  deviceType: string | null;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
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
  { key: 'passkey', label: '通行密钥' },
  { key: 'authenticator', label: 'Authenticator 验证器' },
  { key: 'identity', label: '身份验证' },
  { key: 'devices', label: '登录设备' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function fmtDate(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

/** 轻提示自动消失（默认 4 秒） */
function useAutoClearMessage(
  value: { ok: boolean; text: string } | null,
  setValue: React.Dispatch<React.SetStateAction<{ ok: boolean; text: string } | null>>,
  delay = 4000
) {
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setValue(null), delay);
    return () => clearTimeout(timer);
  }, [value, setValue, delay]);
}

/** 文本轻提示自动消失（默认 4 秒） */
function useAutoClearText(
  value: string,
  setValue: React.Dispatch<React.SetStateAction<string>>,
  delay = 4000
) {
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setValue(''), delay);
    return () => clearTimeout(timer);
  }, [value, setValue, delay]);
}

export default function UcProfile({
  mailEnabled = true,
  smsEnabled = true,
  passkeyEnabled = false,
  authenticatorEnabled = false,
}: {
  mailEnabled?: boolean;
  smsEnabled?: boolean;
  passkeyEnabled?: boolean;
  authenticatorEnabled?: boolean;
}) {
  const bothChannels = mailEnabled && smsEnabled;
  const visibleTabs = TABS.filter(
    (item) =>
      (item.key !== 'passkey' || passkeyEnabled) &&
      (item.key !== 'authenticator' || authenticatorEnabled)
  );
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const tabDragRef = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressTabClickRef = useRef(false);
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('detail');
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);

  // 页签栏支持鼠标滚轮横向滑动
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      el.scrollLeft += delta;
      event.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [loading, passkeyEnabled, authenticatorEnabled]);

  // 资料编辑
  const [editOpen, setEditOpen] = useState(false);
  const [info, setInfo] = useState({ displayName: '', bio: '', avatar: '' });
  const [infoSaving, setInfoSaving] = useState(false);
  const [infoMsg, setInfoMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 密码
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwd, setPwd] = useState({ current: '', next: '', confirm: '' });
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdMsg, setPwdMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 联系方式：邮箱 / 手机号按通道开关显示，两者都开启时可切换
  const [contactTab, setContactTab] = useState<'email' | 'sms'>(mailEnabled ? 'email' : 'sms');
  const [emailForm, setEmailForm] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailCountdown, setEmailCountdown] = useState(0);
  const [emailMsg, setEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);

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

  // 通行密钥
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [passkeyLoading, setPasskeyLoading] = useState(true);
  const [passkeyAdding, setPasskeyAdding] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [passkeySupported, setPasskeySupported] = useState(true);

  // Authenticator 验证器（支持多个）
  const [authList, setAuthList] = useState<
    Array<{ id: string; name: string; createdAt: string; lastUsedAt?: string | null }>
  >([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [authSetup, setAuthSetup] = useState<{
    id: string;
    name: string;
    secret: string;
    uri: string;
    qr: string;
  } | null>(null);
  const [authName, setAuthName] = useState('');
  const [authCode, setAuthCode] = useState('');
  const [authSaving, setAuthSaving] = useState(false);
  const [authMsg, setAuthMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // LDAP 登录绑定
  const [ldapEnabled, setLdapEnabled] = useState(false);
  const [ldapBindings, setLdapBindings] = useState<
    Array<{ identifier: string; createdAt?: string; lastUsedAt?: string | null }>
  >([]);
  const [ldapLoading, setLdapLoading] = useState(true);
  const [ldapForm, setLdapForm] = useState({ username: '', password: '' });
  const [ldapSaving, setLdapSaving] = useState(false);
  const [ldapMsg, setLdapMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ldapRebind, setLdapRebind] = useState(false);
  // 自定义 OAuth2 提供方 slug → 显示名称（登录设备展示用）
  const [oauthNames, setOauthNames] = useState<Record<string, string>>({});
  // 内置第三方账号绑定状态
  const [socialProviders, setSocialProviders] = useState<
    Array<{
      id: string;
      title: string;
      icon?: string;
      ready: boolean;
      bound: boolean;
      identifier: string | null;
      boundAt: string | null;
      displayName?: string | null;
      avatar?: string | null;
      unionId?: string | null;
    }>
  >([]);
  const [socialMsg, setSocialMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [socialRemoving, setSocialRemoving] = useState<string | null>(null);
  // 插件提供的登录方式绑定状态
  const [pluginProviders, setPluginProviders] = useState<
    Array<{
      id: string;
      slug: string;
      key: string;
      title: string;
      description?: string | null;
      logo?: string | null;
      group: 'form' | 'oauth2';
      supportsBinding: boolean;
      ready: boolean;
      enabled: boolean;
      loginFields: Array<{
        key: string;
        label: string;
        type?: 'text' | 'password';
        placeholder?: string;
        required?: boolean;
        defaultValue?: string;
      }>;
      bound: boolean;
      identifier: string | null;
      boundAt: string | null;
      displayName?: string | null;
      avatar?: string | null;
      unionId?: string | null;
    }>
  >([]);
  const [pluginBindOpen, setPluginBindOpen] = useState<string | null>(null);
  const [pluginBindFields, setPluginBindFields] = useState<Record<string, string>>({});
  const [pluginBindSaving, setPluginBindSaving] = useState(false);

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

  // 页面内轻提示统一 4 秒后自动消失
  useAutoClearMessage(infoMsg, setInfoMsg);
  useAutoClearMessage(pwdMsg, setPwdMsg);
  useAutoClearMessage(emailMsg, setEmailMsg);
  useAutoClearMessage(phoneMsg, setPhoneMsg);
  useAutoClearMessage(nameMsg, setNameMsg);
  useAutoClearMessage(passkeyMsg, setPasskeyMsg);
  useAutoClearMessage(authMsg, setAuthMsg);
  useAutoClearMessage(ldapMsg, setLdapMsg);
  useAutoClearMessage(socialMsg, setSocialMsg);
  useAutoClearMessage(sessionMsg, setSessionMsg);

  // 支持 ?tab=identity 定位页签 并展示第三方绑定回调结果
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedTab = params.get('tab');
    if (requestedTab && TABS.some((item) => item.key === requestedTab)) {
      setTab(requestedTab as TabKey);
    }
    const bound = params.get('socialBound');
    const failed = params.get('socialError');
    if (bound || failed) {
      if (failed) {
        setSocialMsg({
          ok: false,
          text:
            failed === 'conflict'
              ? '该第三方账号已绑定其他本地账号 请先在原账号解除绑定'
              : '第三方账号绑定失败 请稍后重试',
        });
      } else {
        setSocialMsg({ ok: true, text: '第三方账号绑定成功 之后可直接用该账号登录当前账号' });
      }
      window.history.replaceState(null, '', '/uc/profile');
    }
  }, []);
  useAutoClearText(prefsMsg, setPrefsMsg);

  useEffect(() => {
    fetch('/api/profile')
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as ProfileData;
        setProfile({
          ...data,
          displayAvatar: data.displayAvatar ?? data.avatar ?? null,
        });
        setInfo({
          displayName: data.displayName || '',
          bio: data.bio || '',
          avatar: data.avatar || '',
        });
        setEmailForm(data.email || '');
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

    fetch('/api/profile/identities', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setLdapEnabled(Boolean(data?.ldapEnabled));
        setLdapBindings(Array.isArray(data?.ldap) ? data.ldap : []);
        setSocialProviders(Array.isArray(data?.socialProviders) ? data.socialProviders : []);
        setPluginProviders(Array.isArray(data?.pluginProviders) ? data.pluginProviders : []);
        const names: Record<string, string> = {};
        for (const item of (data?.oauthProviders ?? []) as Array<{ slug: string; displayName: string }>) {
          names[item.slug] = item.displayName;
        }
        for (const item of (data?.pluginProviders ?? []) as Array<{ id: string; title: string }>) {
          names[item.id] = item.title;
        }
        setOauthNames(names);
      })
      .catch(() => {})
      .finally(() => setLdapLoading(false));

    fetch('/api/profile/passkeys', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setPasskeys(Array.isArray(data?.list) ? data.list : []))
      .catch(() => {})
      .finally(() => setPasskeyLoading(false));

    fetch('/api/profile/authenticator', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setAuthList(Array.isArray(data?.list) ? data.list : []);
      })
      .catch(() => {})
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    setPasskeySupported(
      typeof window !== 'undefined' &&
        window.isSecureContext &&
        typeof window.PublicKeyCredential !== 'undefined'
    );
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

  useEffect(() => {
    if (emailCountdown <= 0) return;
    const timer = setTimeout(() => setEmailCountdown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [emailCountdown]);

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
              bio: info.bio || null,
              avatar: info.avatar || null,
              displayAvatar: data?.displayAvatar ?? (info.avatar || null),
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

  async function sendEmailCode() {
    if (emailSending || emailCountdown > 0) return;
    setEmailMsg(null);
    const target = emailForm.trim();
    if (!target) {
      setEmailMsg({ ok: false, text: '请先填写邮箱' });
      return;
    }
    setEmailSending(true);
    try {
      const res = await fetch('/api/profile/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: target }),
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

  async function saveEmail(e: React.FormEvent) {
    e.preventDefault();
    if (emailSaving) return;
    setEmailMsg(null);
    const nextEmail = emailForm.trim();
    if (!nextEmail) {
      setEmailMsg({ ok: false, text: '请填写邮箱' });
      return;
    }
    const isSuperAdmin = !!profile?.isSuperAdmin;
    if (!isSuperAdmin && !emailCode.trim()) {
      setEmailMsg({ ok: false, text: '请填写邮箱验证码' });
      return;
    }
    setEmailSaving(true);
    try {
      const res = await fetch('/api/profile/email', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: nextEmail,
          code: isSuperAdmin ? undefined : emailCode.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setProfile((p) =>
        p
          ? {
              ...p,
              email: data.email || nextEmail,
              emailVerified: data.emailVerified ?? p.emailVerified,
            }
          : p
      );
      setEmailCode('');
      setEmailMsg({ ok: true, text: data.unchanged ? '邮箱未变化' : '邮箱已保存 并标记为已验证' });
      router.refresh();
    } catch (err) {
      setEmailMsg({ ok: false, text: err instanceof Error ? err.message : '保存失败 请稍后重试' });
    }
    setEmailSaving(false);
  }

  async function savePhone(e: React.FormEvent) {
    e.preventDefault();
    if (phoneSaving) return;
    setPhoneMsg(null);
    setPhoneSaving(true);
    try {
      const isSuperAdmin = !!profile?.isSuperAdmin;
      const res = await fetch('/api/profile/phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneForm.phone,
          code: isSuperAdmin ? undefined : phoneForm.code,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      setProfile((p) =>
        p ? { ...p, phone: data.phone, phoneVerified: new Date().toISOString() } : p
      );
      setPhoneForm((f) => ({ ...f, code: '' }));
      setPhoneMsg({ ok: true, text: '手机号已保存 之后可以接收短信通知' });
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

  async function refreshLdapBindings() {
    const res = await fetch('/api/profile/identities', { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (res.ok) {
      setLdapEnabled(Boolean(data?.ldapEnabled));
      setLdapBindings(Array.isArray(data?.ldap) ? data.ldap : []);
      setSocialProviders(Array.isArray(data?.socialProviders) ? data.socialProviders : []);
      setPluginProviders(Array.isArray(data?.pluginProviders) ? data.pluginProviders : []);
      const names: Record<string, string> = {};
      for (const item of (data?.oauthProviders ?? []) as Array<{ slug: string; displayName: string }>) {
        names[item.slug] = item.displayName;
      }
      for (const item of (data?.pluginProviders ?? []) as Array<{ id: string; title: string }>) {
        names[item.id] = item.title;
      }
      setOauthNames(names);
    }
  }

  async function bindLdap(e: React.FormEvent) {
    e.preventDefault();
    if (ldapSaving) return;
    setLdapMsg(null);
    setLdapSaving(true);
    try {
      const res = await fetch('/api/profile/identities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: ldapForm.username.trim(), password: ldapForm.password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '绑定失败');
      setLdapForm({ username: '', password: '' });
      setLdapRebind(false);
      await refreshLdapBindings();
      setLdapMsg({ ok: true, text: 'LDAP 账号绑定成功 之后可直接用该 LDAP 账号登录当前账号' });
    } catch (err) {
      setLdapMsg({ ok: false, text: err instanceof Error ? err.message : '绑定失败 请稍后重试' });
    }
    setLdapSaving(false);
  }

  async function unbindLdap() {
    if (ldapSaving) return;
    setLdapMsg(null);
    setLdapSaving(true);
    try {
      const res = await fetch('/api/profile/identities', { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '解绑失败');
      setLdapRebind(false);
      await refreshLdapBindings();
      setLdapMsg({ ok: true, text: 'LDAP 账号已解除绑定' });
    } catch (err) {
      setLdapMsg({ ok: false, text: err instanceof Error ? err.message : '解绑失败 请稍后重试' });
    }
    setLdapSaving(false);
  }

  async function unbindSocial(providerId: string) {
    if (socialRemoving) return;
    setSocialMsg(null);
    setSocialRemoving(providerId);
    try {
      const res = await fetch(
        `/api/profile/social-bindings?provider=${encodeURIComponent(providerId)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '解绑失败');
      await refreshLdapBindings();
      setSocialMsg({ ok: true, text: '第三方账号已解除绑定' });
    } catch (err) {
      setSocialMsg({ ok: false, text: err instanceof Error ? err.message : '解绑失败 请稍后重试' });
    }
    setSocialRemoving(null);
  }

  async function bindPluginForm(
    e: React.FormEvent,
    provider: { id: string; title: string }
  ) {
    e.preventDefault();
    if (pluginBindSaving) return;
    setSocialMsg(null);
    setPluginBindSaving(true);
    try {
      const res = await fetch('/api/profile/identities/plugin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider.id, fields: pluginBindFields }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '绑定失败');
      setPluginBindOpen(null);
      setPluginBindFields({});
      await refreshLdapBindings();
      setSocialMsg({ ok: true, text: `${provider.title} 绑定成功 之后可直接用该登录方式登录当前账号` });
    } catch (err) {
      setSocialMsg({ ok: false, text: err instanceof Error ? err.message : '绑定失败 请稍后重试' });
    }
    setPluginBindSaving(false);
  }

  async function refreshPasskeys() {
    const res = await fetch('/api/profile/passkeys', { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (res.ok) setPasskeys(Array.isArray(data?.list) ? data.list : []);
  }

  async function addPasskey() {
    if (passkeyAdding) return;
    setPasskeyMsg(null);
    if (!passkeyEnabled) {
      setPasskeyMsg({ ok: false, text: '站点未开启通行密钥登录' });
      return;
    }
    if (!passkeySupported) {
      setPasskeyMsg({ ok: false, text: '当前浏览器或环境不支持通行密钥' });
      return;
    }
    setPasskeyAdding(true);
    try {
      const optRes = await fetch('/api/profile/passkeys/options', { method: 'POST' });
      const options = await optRes.json().catch(() => null);
      if (!optRes.ok) throw new Error(options?.error || '无法发起通行密钥注册');
      const registration = await startRegistration(options);
      const verifyRes = await fetch('/api/profile/passkeys/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response: registration }),
      });
      const data = await verifyRes.json().catch(() => null);
      if (!verifyRes.ok) throw new Error(data?.error || '通行密钥注册失败');
      await refreshPasskeys();
      setPasskeyMsg({ ok: true, text: '通行密钥添加成功 之后可在登录页使用该设备登录' });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const text =
        name === 'NotAllowedError' || name === 'AbortError'
          ? '已取消添加通行密钥'
          : err instanceof Error
            ? err.message
            : '通行密钥添加失败 请稍后重试';
      setPasskeyMsg({ ok: false, text });
    }
    setPasskeyAdding(false);
  }

  async function deletePasskey(id: string) {
    if (passkeyAdding) return;
    setPasskeyMsg(null);
    setPasskeyAdding(true);
    try {
      const res = await fetch('/api/profile/passkeys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '删除失败');
      await refreshPasskeys();
      setPasskeyMsg({ ok: true, text: '通行密钥已删除' });
    } catch (err) {
      setPasskeyMsg({ ok: false, text: err instanceof Error ? err.message : '删除失败 请稍后重试' });
    }
    setPasskeyAdding(false);
  }

  async function refreshAuthList() {
    const res = await fetch('/api/profile/authenticator', { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data?.list)) setAuthList(data.list);
  }

  async function startAuthSetup(name = '') {
    if (authSaving) return;
    setAuthMsg(null);
    if (!authenticatorEnabled) {
      setAuthMsg({ ok: false, text: '站点未开启 Authenticator 登录' });
      return;
    }
    setAuthSaving(true);
    try {
      const res = await fetch('/api/profile/authenticator/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || undefined }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '无法发起绑定');
      setAuthSetup({
        id: data.id,
        name: typeof data.name === 'string' ? data.name : 'Authenticator 验证器',
        secret: data.secret,
        uri: data.uri,
        qr: data.qr,
      });
      setAuthCode('');
    } catch (err) {
      setAuthMsg({ ok: false, text: err instanceof Error ? err.message : '无法发起绑定 请稍后重试' });
    }
    setAuthSaving(false);
  }

  async function confirmAuthSetup(e: React.FormEvent) {
    e.preventDefault();
    if (authSaving || !authSetup) return;
    setAuthMsg(null);
    setAuthSaving(true);
    try {
      const res = await fetch('/api/profile/authenticator/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: authSetup.id, code: authCode }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '验证失败');
      const name = authSetup.name || 'Authenticator 验证器';
      await refreshAuthList();
      setAuthSetup(null);
      setAuthCode('');
      setAuthName('');
      setAuthMsg({ ok: true, text: `Authenticator「${name}」添加成功 之后可使用验证码登录` });
    } catch (err) {
      setAuthMsg({ ok: false, text: err instanceof Error ? err.message : '验证失败 请稍后重试' });
    }
    setAuthSaving(false);
  }

  async function deleteAuthenticator(id: string, name: string) {
    if (authSaving) return;
    setAuthMsg(null);
    setAuthSaving(true);
    try {
      const res = await fetch(`/api/profile/authenticator?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '删除失败');
      await refreshAuthList();
      setAuthMsg({ ok: true, text: `Authenticator「${name}」已删除` });
    } catch (err) {
      setAuthMsg({ ok: false, text: err instanceof Error ? err.message : '删除失败 请稍后重试' });
    }
    setAuthSaving(false);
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
        {profile?.displayAvatar || profile?.avatar ? (
          <span className="flex h-16 w-16 shrink-0 overflow-hidden rounded-full border border-line bg-bg-secondary">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={(profile.displayAvatar || profile.avatar) as string}
              alt=""
              className="h-full w-full object-cover"
            />
          </span>
        ) : (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CircleUserRound className="h-8 w-8" strokeWidth={1.5} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold">{profile?.displayName}</h1>
          <p className="truncate text-sm text-fg-muted">@{profile?.username}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {profile?.siteOwner && <SiteOwnerBadge />}
            {profile?.roles.map((role) => (
              <span
                key={role}
                className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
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

      {/* 标签页：单行展示 支持鼠标拖动与滚轮横向滑动 隐藏滚动条 */}
      <div
        ref={tabBarRef}
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse' || e.button !== 0) return;
          suppressTabClickRef.current = false;
          tabDragRef.current = {
            startX: e.clientX,
            startLeft: e.currentTarget.scrollLeft,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const drag = tabDragRef.current;
          if (!drag) return;
          const dx = e.clientX - drag.startX;
          if (Math.abs(dx) > 3) drag.moved = true;
          e.currentTarget.scrollLeft = drag.startLeft - dx;
        }}
        onPointerUp={() => {
          const drag = tabDragRef.current;
          if (!drag) return;
          suppressTabClickRef.current = drag.moved;
          tabDragRef.current = null;
        }}
        onPointerLeave={() => {
          tabDragRef.current = null;
        }}
        onPointerCancel={() => {
          tabDragRef.current = null;
        }}
        className="anim-fade-in-up flex cursor-grab select-none items-center gap-1 overflow-x-auto border-b border-line active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {visibleTabs.map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={(e) => {
                if (suppressTabClickRef.current) {
                  suppressTabClickRef.current = false;
                  e.preventDefault();
                  return;
                }
                setTab(item.key);
              }}
              className={`relative shrink-0 whitespace-nowrap px-3 py-2.5 text-sm transition-colors duration-200 active:scale-95 ${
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
                <dt className="shrink-0 text-fg-muted">显示名称</dt>
                <dd className="truncate">{profile?.displayName || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">用户名</dt>
                <dd className="truncate">@{profile?.username}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">电子邮箱</dt>
                <dd className="flex min-w-0 items-center justify-end gap-2">
                  <span className="truncate">{profile?.email || '未设置'}</span>
                  {profile?.email && !profile?.isSuperAdmin && (
                    <span
                      className={`shrink-0 whitespace-nowrap whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${
                        profile.emailVerified
                          ? 'bg-primary/10 text-primary'
                          : 'bg-bg-secondary text-fg-muted'
                      }`}
                    >
                      {profile.emailVerified ? '已验证' : '未验证'}
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">手机号</dt>
                <dd className="flex min-w-0 items-center justify-end gap-2">
                  <span className="truncate">{profile?.phone || '未绑定'}</span>
                  {profile?.phone && !profile?.isSuperAdmin && (
                    <span
                      className={`shrink-0 whitespace-nowrap whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${
                        profile.phoneVerified
                          ? 'bg-primary/10 text-primary'
                          : 'bg-bg-secondary text-fg-muted'
                      }`}
                    >
                      {profile.phoneVerified ? '已验证' : '未验证'}
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">账号状态</dt>
                <dd className="truncate">
                  {profile?.status === 'ENABLED'
                    ? '正常'
                    : profile?.status === 'DISABLED'
                      ? '已禁用'
                      : profile?.status === 'LOCKED'
                        ? '已锁定'
                        : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">角色</dt>
                <dd className="truncate">{profile?.roles.join(' / ') || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">个人简介</dt>
                <dd className="truncate text-right">{profile?.bio || '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">注册时间</dt>
                <dd className="truncate text-right">{fmtDate(profile?.createdAt)}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-fg-muted">最近登录</dt>
                <dd className="truncate text-right">{fmtDate(profile?.lastLoginAt)}</dd>
              </div>
            </dl>
          </section>

          {/* 联系方式：按通道开关显示邮箱 / 手机号，两者都开启时可切换 */}
          <section
            className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm"
            style={{ animationDelay: '0.05s' }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                {!mailEnabled && !smsEnabled ? (
                  <AtSign className="h-4 w-4 text-primary" />
                ) : (!mailEnabled && smsEnabled) || (bothChannels && contactTab === 'sms') ? (
                  <Smartphone className="h-4 w-4 text-primary" />
                ) : (
                  <Mail className="h-4 w-4 text-primary" />
                )}
                {!mailEnabled && !smsEnabled
                  ? '联系方式'
                  : (!mailEnabled && smsEnabled) || (bothChannels && contactTab === 'sms')
                    ? '手机号'
                    : '邮箱'}
              </h2>
              {bothChannels && (
                <div className="inline-flex gap-1 rounded-lg border border-line bg-bg-secondary p-0.5">
                  <button
                    type="button"
                    onClick={() => setContactTab('email')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      contactTab === 'email' ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <Mail className="h-3.5 w-3.5" />
                    邮箱
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactTab('sms')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      contactTab === 'sms' ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    手机号
                  </button>
                </div>
              )}
            </div>

            {!mailEnabled && !smsEnabled ? (
              <p className="text-xs leading-relaxed text-fg-muted">
                站点暂未开启邮件与短信通知通道 暂不支持修改联系方式
              </p>
            ) : (!mailEnabled && smsEnabled) || (bothChannels && contactTab === 'sms') ? (
              <form onSubmit={savePhone} className="space-y-3">
                <p className="text-xs leading-relaxed text-fg-muted">
                  {profile?.isSuperAdmin
                    ? profile?.phone
                      ? `当前绑定 ${profile.phone} 超级管理员保存手机号无需短信验证`
                      : '超级管理员保存手机号无需短信验证'
                    : profile?.phone
                      ? `当前绑定 ${profile.phone}${profile.phoneVerified ? ' 已验证' : ''} 更换需要短信验证`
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
                  {!profile?.isSuperAdmin && (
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
                  )}
                </div>
                {phoneMsg && (
                  <p className={`text-xs anim-fade-in ${phoneMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                    {phoneMsg.text}
                  </p>
                )}
                <button type="submit" disabled={phoneSaving} className={BTN_PRIMARY}>
                  <Save className="h-4 w-4" />
                  {phoneSaving ? '保存中...' : '保存手机号'}
                </button>
              </form>
            ) : (
              <form onSubmit={saveEmail} className="space-y-3">
                <p className="text-xs leading-relaxed text-fg-muted">
                  {profile?.isSuperAdmin
                    ? profile?.email
                      ? `当前邮箱 ${profile.email} 超级管理员保存邮箱无需邮件验证`
                      : '超级管理员保存邮箱无需邮件验证'
                    : profile?.email
                      ? `当前邮箱 ${profile.email} 更换需要邮箱验证码验证`
                      : '绑定邮箱后可用于登录 找回密码与接收邮件通知'}
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="email"
                    value={emailForm}
                    onChange={(e) => setEmailForm(e.target.value)}
                    placeholder="邮箱 如 name@example.com"
                    required
                    className={INPUT_CLS}
                  />
                  {!profile?.isSuperAdmin && (
                    <div className="flex gap-2">
                      <input
                        value={emailCode}
                        onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="邮箱验证码"
                        inputMode="numeric"
                        maxLength={6}
                        className={INPUT_CLS}
                      />
                      <button
                        type="button"
                        onClick={sendEmailCode}
                        disabled={emailSending || emailCountdown > 0}
                        className="shrink-0 whitespace-nowrap rounded border border-line px-3 py-2 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
                      >
                        {emailCountdown > 0 ? `${emailCountdown}s` : emailSending ? '发送中' : '发送验证码'}
                      </button>
                    </div>
                  )}
                </div>
                {emailMsg && (
                  <p className={`text-xs anim-fade-in ${emailMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                    {emailMsg.text}
                  </p>
                )}
                <button type="submit" disabled={emailSaving} className={BTN_PRIMARY}>
                  <Save className="h-4 w-4" />
                  {emailSaving ? '保存中...' : '保存邮箱'}
                </button>
              </form>
            )}
          </section>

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
                placeholder="新的用户名 3-20 位 支持中文"
                minLength={3}
                maxLength={20}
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

      {tab === 'passkey' && passkeyEnabled && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Fingerprint className="h-4 w-4 text-primary" />
              通行密钥
            </h2>
            <button
              type="button"
              onClick={addPasskey}
              disabled={passkeyAdding || !passkeySupported}
              className={BTN_PRIMARY}
            >
              <Plus className="h-4 w-4" />
              {passkeyAdding ? '添加中...' : '添加通行密钥'}
            </button>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-fg-muted">
            通行密钥使用设备指纹 面容或安全密钥完成验证 无需输入密码即可登录 可在此管理已绑定的设备
          </p>

          {!passkeySupported && !passkeyLoading && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              当前浏览器或环境不支持通行密钥 请使用 HTTPS 或 localhost 的受支持浏览器
            </p>
          )}

          {passkeyLoading ? (
            <div className="space-y-2">
              <div className="skeleton h-10" />
              <div className="skeleton h-10" />
            </div>
          ) : passkeys.length > 0 ? (
            <div className="space-y-3">
              {passkeys.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{item.name || '通行密钥'}</p>
                    <p className="mt-0.5 text-xs text-fg-muted">
                      添加于 {fmtDate(item.createdAt)} 最近使用 {fmtDate(item.lastUsedAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deletePasskey(item.id)}
                    disabled={passkeyAdding}
                    className={BTN_OUTLINE}
                  >
                    <Trash2 className="h-4 w-4" />
                    删除
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
              还没有添加通行密钥 点击右上角「添加通行密钥」绑定当前设备
            </p>
          )}

          {passkeyMsg && (
            <p className={`mt-2 text-xs anim-fade-in ${passkeyMsg.ok ? 'text-primary' : 'text-red-500'}`}>
              {passkeyMsg.text}
            </p>
          )}
        </section>
      )}

      {tab === 'authenticator' && authenticatorEnabled && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <KeyRound className="h-4 w-4 text-primary" />
              Authenticator 验证器
            </h2>
            <span
              className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${
                authList.length > 0 ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
              }`}
            >
              {authList.length > 0 ? `已绑定 ${authList.length} 个` : '未绑定'}
            </span>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-fg-muted">
            使用 Google Authenticator Microsoft Authenticator 等应用生成的一次性验证码
            可独立登录 也可作为登录双重验证方式 每个验证器独立密钥 支持添加多个设备
          </p>

          {authLoading ? (
            <div className="space-y-2">
              <div className="skeleton h-10" />
              <div className="skeleton h-10" />
            </div>
          ) : authSetup ? (
            <form onSubmit={confirmAuthSetup} className="space-y-3">
              <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-bg-secondary/40 p-4 sm:flex-row sm:items-start">
                <img
                  src={authSetup.qr}
                  alt="Authenticator 二维码"
                  className="h-40 w-40 shrink-0 rounded bg-white p-2"
                />
                <div className="min-w-0 space-y-2 text-xs text-fg-muted">
                  <p className="leading-relaxed">
                    在验证器应用中添加账号 扫描左侧二维码 或手动输入下方密钥
                  </p>
                  {authSetup.name && <p className="text-fg">验证器名称：{authSetup.name}</p>}
                  <p className="break-all rounded border border-line bg-bg px-2 py-1.5 font-mono text-[11px] text-fg">
                    {authSetup.secret}
                  </p>
                  <p className="leading-relaxed">添加后输入应用中显示的 6 位验证码完成绑定</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={authCode}
                  onChange={(e) => setAuthCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 位验证码"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  required
                  className={`${INPUT_CLS} w-40`}
                />
                <button type="submit" disabled={authSaving} className={BTN_PRIMARY}>
                  <ShieldCheck className="h-4 w-4" />
                  {authSaving ? '验证中...' : '完成绑定'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthSetup(null);
                    setAuthCode('');
                    setAuthMsg(null);
                    void refreshAuthList();
                  }}
                  disabled={authSaving}
                  className={BTN_OUTLINE}
                >
                  取消
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {authList.length > 0 ? (
                <div className="space-y-2">
                  {authList.map((cred) => (
                    <div
                      key={cred.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{cred.name}</p>
                        <p className="mt-0.5 text-xs text-fg-muted">
                          添加时间 {fmtDate(cred.createdAt)}
                          {cred.lastUsedAt ? ` · 最近使用 ${fmtDate(cred.lastUsedAt)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteAuthenticator(cred.id, cred.name)}
                        disabled={authSaving}
                        className={BTN_OUTLINE}
                      >
                        <Trash2 className="h-4 w-4" />
                        {authSaving ? '处理中...' : '删除'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
                  尚未添加 Authenticator 验证器 添加后可使用验证器动态码登录 支持同时绑定多个设备
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-secondary/30 p-3">
                <input
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="备注名称（选填 如 手机 / 备用设备）"
                  maxLength={30}
                  className={`${INPUT_CLS} min-w-[180px] flex-1`}
                />
                <button
                  type="button"
                  onClick={() => startAuthSetup(authName)}
                  disabled={authSaving}
                  className={BTN_PRIMARY}
                >
                  <Plus className="h-4 w-4" />
                  {authSaving ? '生成中...' : authList.length > 0 ? '添加 Authenticator' : '绑定 Authenticator'}
                </button>
              </div>
            </div>
          )}

          {authMsg && (
            <p className={`mt-2 text-xs anim-fade-in ${authMsg.ok ? 'text-primary' : 'text-red-500'}`}>
              {authMsg.text}
            </p>
          )}
        </section>
      )}

      {tab === 'identity' && (
        <>
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Server className="h-4 w-4 text-primary" />
                LDAP 登录
              </h2>
            <span
              className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${
                ldapBindings.length > 0
                  ? 'bg-primary/10 text-primary'
                  : 'bg-bg-secondary text-fg-muted'
              }`}
            >
              {ldapBindings.length > 0 ? '已绑定' : ldapEnabled ? '未绑定' : '未开启'}
            </span>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-fg-muted">
            绑定后可直接使用 LDAP 账号与密码登录当前本地账号 登录仍受人机验证与双重验证等安全设置约束
          </p>

          {ldapLoading ? (
            <div className="space-y-2">
              <div className="skeleton h-10" />
              <div className="skeleton h-10" />
            </div>
          ) : ldapBindings.length > 0 ? (
            <div className="space-y-3">
              {!ldapEnabled && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  站点当前未开启 LDAP 登录 已绑定账号暂不可用于登录
                </p>
              )}
              {ldapBindings.map((binding) => (
                <div
                  key={binding.identifier}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs text-fg-muted">已绑定 LDAP 账号</p>
                    <p className="truncate text-sm font-medium">{binding.identifier}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {ldapEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          setLdapRebind((value) => !value);
                          setLdapMsg(null);
                        }}
                        disabled={ldapSaving}
                        className={BTN_OUTLINE}
                      >
                        <RefreshCw className="h-4 w-4" />
                        {ldapRebind ? '取消换绑' : '换绑'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={unbindLdap}
                      disabled={ldapSaving}
                      className={BTN_OUTLINE}
                    >
                      <LogOut className="h-4 w-4" />
                      {ldapSaving ? '处理中...' : '解除绑定'}
                    </button>
                  </div>
                </div>
              ))}
              {ldapRebind && ldapEnabled && (
                <form onSubmit={bindLdap} className="space-y-3 rounded-lg border border-line bg-bg-secondary/30 p-3">
                  <p className="text-xs text-fg-muted">
                    输入新的 LDAP 账号与密码 验证通过后将替换当前绑定的账号
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={ldapForm.username}
                      onChange={(e) => setLdapForm({ ...ldapForm, username: e.target.value })}
                      placeholder="新的 LDAP 账号"
                      autoComplete="username"
                      required
                      className={INPUT_CLS}
                    />
                    <input
                      type="password"
                      value={ldapForm.password}
                      onChange={(e) => setLdapForm({ ...ldapForm, password: e.target.value })}
                      placeholder="LDAP 密码"
                      autoComplete="current-password"
                      required
                      className={INPUT_CLS}
                    />
                  </div>
                  <button type="submit" disabled={ldapSaving} className={BTN_PRIMARY}>
                    <ShieldCheck className="h-4 w-4" />
                    {ldapSaving ? '绑定中...' : '确认换绑'}
                  </button>
                </form>
              )}
            </div>
          ) : !ldapEnabled ? (
            <p className="rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
              站点未开启 LDAP 登录 如需绑定 LDAP 账号请联系站长在后台设置中开启
            </p>
          ) : (
            <form onSubmit={bindLdap} className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  value={ldapForm.username}
                  onChange={(e) => setLdapForm({ ...ldapForm, username: e.target.value })}
                  placeholder="LDAP 账号"
                  autoComplete="username"
                  required
                  className={INPUT_CLS}
                />
                <input
                  type="password"
                  value={ldapForm.password}
                  onChange={(e) => setLdapForm({ ...ldapForm, password: e.target.value })}
                  placeholder="LDAP 密码"
                  autoComplete="current-password"
                  required
                  className={INPUT_CLS}
                />
              </div>
              <button type="submit" disabled={ldapSaving} className={BTN_PRIMARY}>
                <ShieldCheck className="h-4 w-4" />
                {ldapSaving ? '绑定中...' : '绑定 LDAP 账号'}
              </button>
            </form>
          )}

            {ldapMsg && (
              <p className={`mt-2 text-xs anim-fade-in ${ldapMsg.ok ? 'text-primary' : 'text-red-500'}`}>
                {ldapMsg.text}
              </p>
            )}
        </section>

        <section className="anim-fade-in-up mt-5 rounded-xl border border-line bg-bg p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Link2 className="h-4 w-4 text-primary" />
              第三方账号
            </h2>
            <span
              className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${
                socialProviders.some((item) => item.bound) ||
                pluginProviders.some((item) => item.bound)
                  ? 'bg-primary/10 text-primary'
                  : 'bg-bg-secondary text-fg-muted'
              }`}
            >
              {socialProviders.some((item) => item.bound) ||
              pluginProviders.some((item) => item.bound)
                ? `已绑定 ${
                    socialProviders.filter((item) => item.bound).length +
                    pluginProviders.filter((item) => item.bound).length
                  }`
                : '未绑定'}
            </span>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-fg-muted">
            绑定后可免邮箱直接使用对应第三方账号登录当前本地账号 一个本地账号同一平台仅保留一个绑定
          </p>

          {socialMsg && (
            <p
              className={`mb-3 flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs anim-fade-in ${
                socialMsg.ok
                  ? 'border-primary/20 bg-primary/5 text-primary'
                  : 'border-red-200 bg-red-50 text-red-500'
              }`}
            >
              {socialMsg.text}
            </p>
          )}

          {socialProviders.length === 0 && pluginProviders.length === 0 ? (
            <p className="rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
              站点暂未配置可用的第三方登录方式 如需绑定请联系站长在后台身份认证中配置
            </p>
          ) : (
            <>
              {socialProviders.length > 0 && (
            <div className="space-y-2">
              {socialProviders.map((provider) => (
                <div
                  key={provider.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 transition-colors duration-200 hover:bg-bg-secondary/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-bg">
                      {provider.bound && provider.avatar ? (
                        <img
                          src={provider.avatar}
                          alt={provider.displayName || provider.title}
                          className="h-full w-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : provider.icon ? (
                        <img
                          src={provider.icon}
                          alt={provider.title}
                          className="h-5 w-5"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Link2 className="h-4 w-4 text-fg-muted" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <span className="truncate">
                          {provider.bound && provider.displayName
                            ? provider.displayName
                            : provider.title}
                        </span>
                        {provider.bound ? (
                          <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                            已绑定
                          </span>
                        ) : provider.ready ? (
                          <span className="whitespace-nowrap rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                            未绑定
                          </span>
                        ) : (
                          <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-600">
                            站点未开启
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-fg-muted">
                        {provider.bound
                          ? `${provider.title}${provider.identifier ? ` · 标识 ${provider.identifier}` : ''}`
                          : provider.ready
                            ? '授权后即可绑定到当前账号'
                            : '需要先在后台身份认证中配置并启用该登录方式'}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {provider.bound ? (
                      <button
                        type="button"
                        onClick={() => unbindSocial(provider.id)}
                        disabled={socialRemoving !== null}
                        className={BTN_OUTLINE}
                      >
                        <LogOut className="h-4 w-4" />
                        {socialRemoving === provider.id ? '处理中...' : '解除绑定'}
                      </button>
                    ) : provider.ready ? (
                      <a
                        href={`/api/auth/social/start/${provider.id}?bind=1`}
                        className={BTN_OUTLINE}
                      >
                        <Link2 className="h-4 w-4" />
                        绑定
                      </a>
                    ) : (
                      <span className="text-xs text-fg-muted">不可用</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
              )}

              {pluginProviders.length > 0 && (
                <div className={socialProviders.length > 0 ? 'mt-5' : ''}>
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                    <Server className="h-3.5 w-3.5" />
                    插件登录方式
                  </p>
                  <div className="space-y-2">
                    {pluginProviders.map((provider) => (
                      <div
                        key={provider.id}
                        className="rounded-lg border border-line bg-bg-secondary/40 px-3 py-2.5 transition-colors duration-200 hover:bg-bg-secondary/70"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-bg">
                              {provider.bound && provider.avatar ? (
                                <img
                                  src={provider.avatar}
                                  alt={provider.displayName || provider.title}
                                  className="h-full w-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              ) : provider.logo ? (
                                <img
                                  src={provider.logo}
                                  alt={provider.title}
                                  className="h-5 w-5 rounded-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <Server className="h-4 w-4 text-fg-muted" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                <span className="truncate">
                                  {provider.bound && provider.displayName
                                    ? provider.displayName
                                    : provider.title}
                                </span>
                                {provider.bound ? (
                                  <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                                    已绑定
                                  </span>
                                ) : (
                                  <span className="whitespace-nowrap rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                                    未绑定
                                  </span>
                                )}
                              </p>
                              <p className="mt-0.5 truncate text-xs text-fg-muted">
                                {provider.bound
                                  ? `${provider.title}${provider.identifier ? ` · 标识 ${provider.identifier}` : ''}`
                                  : provider.group === 'oauth2'
                                    ? '授权后即可绑定到当前账号'
                                    : '填写该登录方式的账号信息完成绑定'}
                              </p>
                            </div>
                          </div>
                          <div className="shrink-0">
                            {provider.bound ? (
                              <button
                                type="button"
                                onClick={() => unbindSocial(provider.id)}
                                disabled={socialRemoving !== null}
                                className={BTN_OUTLINE}
                              >
                                <LogOut className="h-4 w-4" />
                                {socialRemoving === provider.id ? '处理中...' : '解除绑定'}
                              </button>
                            ) : provider.group === 'oauth2' ? (
                              <a
                                href={`/api/auth/plugin/${provider.slug}/${provider.key}/start?bind=1`}
                                className={BTN_OUTLINE}
                              >
                                <Link2 className="h-4 w-4" />
                                绑定
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setPluginBindOpen(pluginBindOpen === provider.id ? null : provider.id);
                                  setPluginBindFields({});
                                }}
                                className={BTN_OUTLINE}
                              >
                                <Link2 className="h-4 w-4" />
                                {pluginBindOpen === provider.id ? '取消' : '绑定'}
                              </button>
                            )}
                          </div>
                        </div>
                        {pluginBindOpen === provider.id && !provider.bound && provider.group === 'form' && (
                          <form
                            onSubmit={(e) => bindPluginForm(e, provider)}
                            className="mt-3 space-y-2 border-t border-line pt-3 anim-fade-in"
                          >
                            <div className="grid gap-2 sm:grid-cols-2">
                              {provider.loginFields.map((field) => (
                                <input
                                  key={field.key}
                                  type={field.type === 'password' ? 'password' : 'text'}
                                  value={pluginBindFields[field.key] ?? field.defaultValue ?? ''}
                                  onChange={(e) =>
                                    setPluginBindFields((prev) => ({
                                      ...prev,
                                      [field.key]: e.target.value,
                                    }))
                                  }
                                  placeholder={field.placeholder || field.label}
                                  required={field.required !== false}
                                  className={INPUT_CLS}
                                />
                              ))}
                            </div>
                            <button
                              type="submit"
                              disabled={pluginBindSaving}
                              className={BTN_PRIMARY}
                            >
                              {pluginBindSaving ? '绑定中...' : '确认绑定'}
                            </button>
                          </form>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
        </>
      )}

      {tab === 'notify' && (
        <section className="anim-fade-in-up rounded-xl border border-line bg-bg p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BellRing className="h-4 w-4 text-primary" />
            通知配置
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">
            仅展示当前账号可能收到的通知类型与后台已开启的通知渠道。站点的发信总开关与评论通知开关仍然生效。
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
                    <th className="whitespace-nowrap py-2.5 pr-3 font-medium">通知类型</th>
                    {prefChannels.map((channel) => (
                      <th key={channel.key} className="whitespace-nowrap px-2 py-2.5 text-center font-medium">
                        {channel.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {prefTypes.map((type) => (
                    <tr key={type.key} className="transition-colors duration-150 hover:bg-bg-secondary/50">
                      <td className="py-3 pr-3">
                        <p className="whitespace-nowrap font-medium">{type.label}</p>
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
                      {item.loginMethod && (
                        <span className="whitespace-nowrap rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                          {formatLoginMethod(item.loginMethod, oauthNames)}
                        </span>
                      )}
                      {item.current && (
                        <span className="whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                          当前设备
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-fg-muted">
                      {item.ip || '未知 IP'}
                      {item.location ? ` · ${item.location}` : ''}
                      {' · '}最近活跃 {fmtDate(item.lastActiveAt)}
                      {typeof item.remainingDays === 'number' && ` · 有效期剩余 ${item.remainingDays} 天`}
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
            <label className="mb-1 block text-xs font-medium text-fg-muted">头像</label>
            <ImageInput
              value={info.avatar}
              onChange={(value) => setInfo({ ...info, avatar: value })}
              scene="logo"
              uploadOnly
              uploadText="上传头像"
              simpleUpload={!profile?.isSuperAdmin}
            />
            <p className="mt-1 text-[11px] leading-relaxed text-fg-muted">
              上传的头像保存在本地 logo 目录并自动压缩到合适尺寸 留空时使用已绑定第三方账号的头像 都没有则显示默认头像
            </p>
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
