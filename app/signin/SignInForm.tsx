'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import {
  CloudRain,
  Fingerprint,
  Github,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Server,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { useCaptchaGate } from '@/components/shared/CaptchaDialog';
import { BRAND_AUTH_ICONS } from '@/lib/brand-icons';
import { safeRedirectPath } from '@/lib/safe-redirect';

type LoginMode = 'password' | 'code' | 'sms' | 'ldap' | 'authenticator' | 'plugin';
type TwoFactorMethod = 'authenticator' | 'email' | 'sms';

interface PluginProviderItem {
  id: string;
  slug: string;
  key: string;
  title: string;
  description?: string | null;
  logo?: string | null;
  group: 'form' | 'oauth2';
  loginFields?: Array<{
    key: string;
    label: string;
    type?: 'text' | 'password';
    placeholder?: string;
    required?: boolean;
    defaultValue?: string;
  }>;
}

/** 根据 NextAuth 返回的错误码显示中文提示 */
function resolveError(code?: string) {
  switch (code) {
    case 'LDAP_NOT_REGISTERED':
      return '该 LDAP 账号尚未绑定本地账号，请先登录本地账号后在个人中心绑定';
    case 'LDAP_AUTO_CREATE_FAILED':
      return 'LDAP 账号自动创建失败 请检查目录返回的用户名与邮箱或联系管理员';
    case 'PLUGIN_FIELDS_REQUIRED':
      return '请填写完整的登录信息';
    case 'PLUGIN_AUTH_FAILED':
      return '插件登录验证失败 请检查账号或输入';
    case 'PLUGIN_NOT_BOUND':
      return '该账号尚未绑定本地账号 请先使用本地账号登录后在个人中心绑定 或联系管理员开启自动创建';
    case 'plugin_invalid':
      return '该插件登录方式不可用 请检查插件是否已启用';
    case 'plugin_unavailable':
      return '该登录方式尚未启用或配置不完整 请联系管理员';
    case 'plugin_error':
      return '插件登录发起失败 请稍后重试';
    case 'plugin_state':
      return '登录请求已过期 请重新发起';
    case 'plugin_denied':
      return '已取消授权或未获得授权码';
    case 'plugin_failed':
      return '插件登录验证失败 请稍后重试';
    case 'plugin_bind_disabled':
      return '该登录方式不支持在个人中心绑定';
    case 'ACCOUNT_BANNED':
      return '账号已被封禁，可在封禁申诉页提交申诉';
    case 'ACCOUNT_DISABLED':
      return '账号已被禁用，无法登录';
    case 'ACCOUNT_LOCKED':
      return '账号已被锁定，请稍后再试';
    case 'CODE_INVALID':
      return '验证码错误或已过期';
    case 'AUTHENTICATOR_INVALID':
      return '账号未绑定验证器或验证码错误';
    case 'AUTHENTICATOR_DISABLED':
      return '站点未开启 Authenticator 登录';
    case 'TWO_FACTOR_REQUIRED':
      return '请输入验证码完成验证';
    case 'TWO_FACTOR_AUTHENTICATOR_REQUIRED':
      return '请输入 Authenticator 验证器中的 6 位验证码';
    case 'TWO_FACTOR_SMS_REQUIRED':
      return '请输入短信验证码完成验证';
    case 'TWO_FACTOR_INVALID':
      return '验证码错误或已过期';
    case 'TWO_FACTOR_SEND_FAILED':
      return '验证码发送失败 请稍后重试';
    case 'TWO_FACTOR_ONLY_PASSWORD':
      return '站点已启用登录双重验证 请使用密码登录并完成二次验证';
    case 'CAPTCHA_REQUIRED':
      return '请完成人机验证';
    case 'CAPTCHA_INVALID':
      return '人机验证未通过 请重试';
    case 'PASSKEY_INVALID':
      return '通行密钥验证失败 请重试';
    case 'PASSKEY_NOT_FOUND':
      return '该通行密钥未绑定账号';
    case 'PASSKEY_CHALLENGE_EXPIRED':
      return '通行密钥验证已过期 请重试';
    case 'PASSKEY_DISABLED':
      return '站点未开启通行密钥登录';
    case 'TOO_MANY_ATTEMPTS':
      return '尝试过于频繁 请稍后再试';
    case 'OAuthAccountNotLinked':
      return '该第三方账号尚未绑定本地账号 请先用账号密码登录后在个人中心绑定';
    case 'AccessDenied':
      return '该第三方账号无法登录 请确认已绑定且账号状态正常';
    case 'Configuration':
      return '登录配置不完整 请联系管理员';
    default:
      return '用户名或密码错误';
  }
}

const inputBase =
  'w-full pl-10 pr-3 py-2.5 rounded border border-line bg-bg text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function SignInForm({
  mailEnabled = true,
  smsEnabled = false,
  allowRegister = false,
  ldapEnabled = false,
  passkeyEnabled = false,
  authenticatorEnabled = false,
  oauth = {},
  pluginProviders = [],
  rememberMeDays = 30,
}: {
  mailEnabled?: boolean;
  smsEnabled?: boolean;
  allowRegister?: boolean;
  ldapEnabled?: boolean;
  passkeyEnabled?: boolean;
  authenticatorEnabled?: boolean;
  /** 后台设置的「记住登录天数」 */
  rememberMeDays?: number;
  oauth?: {
    github?: boolean;
    google?: boolean;
    wechat?: boolean;
    custom?: Array<{ slug: string; displayName: string; description?: string | null; logoUrl?: string | null }>;
    more?: Array<{ id: string; title: string; icon: string }>;
  };
  /** 插件提供的登录方式（已启用且配置齐全） */
  pluginProviders?: PluginProviderItem[];
}) {
  const searchParams = useSearchParams();
  const redirect = safeRedirectPath(searchParams.get('redirect') || searchParams.get('callbackUrl'));

  const [mode, setMode] = useState<LoginMode>('password');
  const [pluginModeId, setPluginModeId] = useState<string | null>(null);
  const [pluginFields, setPluginFields] = useState<Record<string, Record<string, string>>>({});
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [phone, setPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [smsCountdown, setSmsCountdown] = useState(0);
  const [smsSending, setSmsSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [twoFactorMethod, setTwoFactorMethod] = useState<TwoFactorMethod>('email');
  const [twoFactorHasAuthenticator, setTwoFactorHasAuthenticator] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorNotice, setTwoFactorNotice] = useState('');
  const [authenticatorName, setAuthenticatorName] = useState('');
  const [authenticatorCode, setAuthenticatorCode] = useState('');
  const [passkeySupported, setPasskeySupported] = useState(false);
  // 人机验证改为点击按钮时弹窗完成
  const captchaGate = useCaptchaGate('login');
  // 其他登录方式：单行横向滑动 支持鼠标按住拖动
  const oauthScrollRef = useRef<HTMLDivElement>(null);
  const oauthDragRef = useRef({ down: false, moved: false, startX: 0, startLeft: 0 });
  const rememberDays = Math.max(1, Math.min(365, Math.round(Number(rememberMeDays) || 30)));
  const rememberValue = remember ? '1' : '0';

  /** OAuth 直连回调通过短时 Cookie 传递「不记住账户」标记 */
  function syncNoRememberCookie(checked: boolean) {
    if (typeof document === 'undefined') return;
    if (checked) {
      document.cookie = 'rn_no_remember=; Path=/; Max-Age=0; SameSite=Lax';
    } else {
      document.cookie = 'rn_no_remember=1; Path=/; Max-Age=600; SameSite=Lax';
    }
  }

  function toggleRemember(checked: boolean) {
    setRemember(checked);
    syncNoRememberCookie(checked);
  }

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const drag = oauthDragRef.current;
      if (!drag.down) return;
      const el = oauthScrollRef.current;
      if (!el) return;
      const dx = e.clientX - drag.startX;
      if (Math.abs(dx) > 4) {
        drag.moved = true;
        el.scrollLeft = drag.startLeft - dx;
      }
    };
    const onUp = () => {
      if (!oauthDragRef.current.down) return;
      oauthDragRef.current.down = false;
      window.setTimeout(() => {
        oauthDragRef.current.moved = false;
      }, 0);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  useEffect(() => {
    setPasskeySupported(
      typeof window !== 'undefined' &&
        window.isSecureContext &&
        typeof window.PublicKeyCredential !== 'undefined'
    );
  }, []);

  // 发送验证码后的 60 秒倒计时
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  useEffect(() => {
    if (smsCountdown <= 0) return;
    const timer = setTimeout(() => setSmsCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [smsCountdown]);

  // 切换登录方式时清空错误提示与双重验证状态
  function switchMode(next: LoginMode, pluginId?: string) {
    setMode(next);
    setPluginModeId(next === 'plugin' ? (pluginId ?? null) : null);
    setError('');
    setTwoFactorStep(false);
    setTwoFactorHasAuthenticator(false);
    setTwoFactorMethod(mailEnabled ? 'email' : smsEnabled ? 'sms' : 'email');
    setTwoFactorCode('');
    setTwoFactorNotice('');
  }

  /** 统一处理登录接口返回：双重验证进入下一步 / 错误提示 */
  function applyAuthResult(
    result: { error?: string | null; code?: string | null } | undefined | null
  ): boolean {
    if (!result?.error) return true;
    if (
      result.code === 'TWO_FACTOR_REQUIRED' ||
      result.code === 'TWO_FACTOR_SMS_REQUIRED' ||
      result.code === 'TWO_FACTOR_AUTHENTICATOR_REQUIRED'
    ) {
      setTwoFactorStep(true);
      setTwoFactorCode('');
      if (result.code === 'TWO_FACTOR_AUTHENTICATOR_REQUIRED') {
        setTwoFactorHasAuthenticator(true);
        setTwoFactorMethod('authenticator');
        setTwoFactorNotice('请输入 Authenticator 验证器中的 6 位验证码');
      } else if (result.code === 'TWO_FACTOR_SMS_REQUIRED') {
        setTwoFactorMethod('sms');
        setTwoFactorNotice('验证码已发送 请查收手机短信');
      } else {
        setTwoFactorMethod('email');
        setTwoFactorNotice('验证码已发送 请查收邮箱');
      }
      setError('');
    } else if (result.code === 'TWO_FACTOR_INVALID') {
      setTwoFactorStep(true);
      setError('验证码错误或已过期');
    } else if (result.code === 'ACCOUNT_BANNED') {
      // 被封禁账号直接转到独立申诉页，带上用户名便于申诉接口关联账号
      const params = username.trim() ? `?username=${encodeURIComponent(username.trim())}` : '';
      window.location.href = `/banned${params}`;
    } else {
      setError(resolveError(result.code ?? undefined));
    }
    return false;
  }

  function switchTwoFactorMethod(next: TwoFactorMethod) {
    setTwoFactorMethod(next);
    setTwoFactorCode('');
    setError('');
    setTwoFactorNotice(
      next === 'authenticator'
        ? '请输入 Authenticator 验证器中的 6 位验证码'
        : next === 'email'
          ? '点击发送验证码 验证码将发送到账号绑定的邮箱'
          : '点击发送验证码 验证码将发送到账号绑定的手机'
    );
  }

  // 回调地址携带的插件/社交错误码：首次进入时提示
  useEffect(() => {
    const code = searchParams.get('error');
    if (code && (code.startsWith('plugin_') || code.startsWith('social_'))) {
      setError(resolveError(code));
    }
  }, [searchParams]);

  // 插件表单登录：宿主渲染输入字段 校验与账号策略由宿主统一处理
  async function handlePluginLogin(e: React.FormEvent, provider: PluginProviderItem) {
    e.preventDefault();
    setError('');
    const fields = pluginFields[provider.id] ?? {};
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('plugin-login', {
          providerKey: provider.id,
          fields: JSON.stringify(fields),
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          ...(twoFactorStep ? { twoFactorCode: twoFactorCode.trim(), twoFactorMethod } : {}),
          redirect: false,
        });
        if (!applyAuthResult(result)) {
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  function cancelTwoFactor() {
    setTwoFactorStep(false);
    setTwoFactorHasAuthenticator(false);
    setTwoFactorCode('');
    setTwoFactorNotice('');
    setError('');
  }

  /** 按当前登录方式与所选二次验证方式重新提交空验证码 触发服务端发送验证码 */
  async function sendTwoFactorCode() {
    if (loading) return;
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const payload = {
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          twoFactorCode: '',
          twoFactorMethod,
        };
        let result;
        if (mode === 'plugin' && selectedPlugin) {
          const fields = pluginFields[selectedPlugin.id] ?? {};
          result = await signIn('plugin-login', {
            providerKey: selectedPlugin.id,
            fields: JSON.stringify(fields),
            ...payload,
            redirect: false,
          });
        } else if (mode === 'ldap') {
          result = await signIn('credentials', {
            username,
            password,
            loginMethod: 'ldap',
            ...payload,
            redirect: false,
          });
        } else {
          result = await signIn('credentials', {
            username,
            password,
            ...payload,
            redirect: false,
          });
        }
        if (!applyAuthResult(result)) {
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('验证码发送失败 请稍后重试');
        setLoading(false);
      }
    }, '确认发送');
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('credentials', {
          username,
          password,
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          ...(twoFactorStep ? { twoFactorCode: twoFactorCode.trim(), twoFactorMethod } : {}),
          redirect: false,
        });
        if (!applyAuthResult(result)) {
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  async function handleLdapLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('credentials', {
          username,
          password,
          loginMethod: 'ldap',
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          ...(twoFactorStep ? { twoFactorCode: twoFactorCode.trim(), twoFactorMethod } : {}),
          redirect: false,
        });
        if (!applyAuthResult(result)) {
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  async function handleSendCode() {
    if (!email.trim()) {
      setError('请先填写邮箱');
      return;
    }
    setError('');
    await captchaGate.request(async (captcha) => {
      setSending(true);
      try {
        const res = await fetch('/api/auth/email-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            captchaCode: captcha.code || '',
            captchaTurnstileToken: captcha.turnstileToken || '',
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setError(data?.error || '验证码发送失败，请稍后重试');
        } else {
          setCountdown(60);
        }
      } catch {
        setError('验证码发送失败，请稍后重试');
      }
      setSending(false);
    }, '确认发送');
  }

  async function handleCodeLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('email-code', {
          email: email.trim(),
          code: code.trim(),
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          redirect: false,
        });
        if (result?.error) {
          setError(resolveError(result.code));
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  async function handleSendSmsCode() {
    if (!phone.trim()) {
      setError('请先填写手机号');
      return;
    }
    setError('');
    await captchaGate.request(async (captcha) => {
      setSmsSending(true);
      try {
        const res = await fetch('/api/auth/sms-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: phone.trim(),
            purpose: 'login',
            captchaCode: captcha.code || '',
            captchaTurnstileToken: captcha.turnstileToken || '',
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setError(data?.error || '验证码发送失败，请稍后重试');
        } else {
          setSmsCountdown(60);
        }
      } catch {
        setError('验证码发送失败，请稍后重试');
      }
      setSmsSending(false);
    }, '确认发送');
  }

  async function handleSmsLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('sms-code', {
          phone: phone.trim(),
          code: smsCode.trim(),
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          redirect: false,
        });
        if (result?.error) {
          setError(resolveError(result.code));
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  async function handleAuthenticatorLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    await captchaGate.request(async (captcha) => {
      setLoading(true);
      try {
        const result = await signIn('authenticator', {
          username: authenticatorName.trim(),
          code: authenticatorCode.trim(),
          captchaCode: captcha.code || '',
          captchaTurnstileToken: captcha.turnstileToken || '',
          remember: rememberValue,
          redirect: false,
        });
        if (result?.error) {
          setError(resolveError(result.code));
          setLoading(false);
        } else {
          window.location.href = redirect;
        }
      } catch {
        setError('登录失败 请稍后重试');
        setLoading(false);
      }
    }, '确认登录');
  }

  // 通行密钥本身已完成设备私钥签名与用户验证 无需再叠加人机验证
  async function handlePasskeyLogin() {
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const optRes = await fetch('/api/auth/passkey/options', { method: 'POST', cache: 'no-store' });
      const options = await optRes.json().catch(() => null);
      if (!optRes.ok) throw new Error(options?.error || '无法发起通行密钥验证');
      const assertion = await startAuthentication(options);
      const result = await signIn('passkey', {
        response: JSON.stringify(assertion),
        remember: rememberValue,
        redirect: false,
      });
      if (result?.error) {
        setError(resolveError(result.code));
        setLoading(false);
      } else {
        window.location.href = redirect;
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        setError('已取消通行密钥验证');
      } else {
        setError(err instanceof Error && err.message ? err.message : '通行密钥验证失败 请重试');
      }
      setLoading(false);
    }
  }

  // 开启登录双重验证后停用单因子验证码快捷登录
  // 邮箱 / 短信验证码登录始终按通道配置提供 不再因登录双重验证隐藏
  const hasOAuth = Boolean(
    oauth?.github ||
      oauth?.google ||
      oauth?.wechat ||
      (oauth?.custom && oauth.custom.length > 0) ||
      (oauth?.more && oauth.more.length > 0) ||
      pluginProviders.length > 0
  );
  const selectedPlugin = pluginProviders.find(
    (item) => item.group === 'form' && item.id === pluginModeId
  );
  const pluginLoginFields = selectedPlugin?.loginFields ?? [];
  const pluginFormValues = selectedPlugin
    ? Object.fromEntries(
        pluginLoginFields.map((field) => [
          field.key,
          pluginFields[selectedPlugin.id]?.[field.key] ?? field.defaultValue ?? '',
        ])
      )
    : {};

  // 鼠标滚轮纵向滚动转为横向滑动
  useEffect(() => {
    const el = oauthScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, twoFactorStep, ldapEnabled, passkeyEnabled, passkeySupported, authenticatorEnabled, hasOAuth]);

  function handleOAuthLogin(provider: string) {
    if (loading) return;
    setError('');
    setLoading(true);
    syncNoRememberCookie(remember);
    // 记录回跳地址与记住账户开关 供 OAuth 回调后的二次验证桥接页使用
    if (typeof document !== 'undefined') {
      const payload = encodeURIComponent(JSON.stringify({ redirect, remember }));
      document.cookie = `rn_oauth_return=${payload}; Path=/; Max-Age=600; SameSite=Lax`;
    }
    void signIn(provider, { callbackUrl: redirect });
  }

  const mailCodeEnabled = mailEnabled;
  const smsCodeEnabled = smsEnabled;
  const showModeTabs = mailCodeEnabled || smsCodeEnabled;
  const tabCount = 1 + (mailCodeEnabled ? 1 : 0) + (smsCodeEnabled ? 1 : 0);
  const tabCols = tabCount === 3 ? 'grid-cols-3' : tabCount === 2 ? 'grid-cols-2' : 'grid-cols-1';

  // 记住账户：放在各登录表单内、提交按钮上方
  const rememberCheckbox = (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted transition-colors hover:text-fg">
      <input
        type="checkbox"
        checked={remember}
        onChange={(e) => toggleRemember(e.target.checked)}
        className="h-3.5 w-3.5 accent-primary"
      />
      <span>记住账户（{rememberDays} 天内免登录）</span>
    </label>
  );

  // 二次验证：已绑定验证器时可选择验证器或邮箱/短信验证码
  const twoFactorMethods: Array<{ key: TwoFactorMethod; label: string }> = [];
  if (twoFactorHasAuthenticator) twoFactorMethods.push({ key: 'authenticator', label: '验证器' });
  if (mailEnabled) twoFactorMethods.push({ key: 'email', label: '邮箱验证码' });
  if (smsEnabled) twoFactorMethods.push({ key: 'sms', label: '短信验证码' });

  const twoFactorCodeField = (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">二次验证</p>
          <p className="mt-0.5 text-xs text-fg-muted">请选择验证方式并输入 6 位验证码</p>
        </div>
      </div>
      {twoFactorMethods.length > 1 && (
        <div
          className={`grid gap-1 rounded-lg bg-bg-secondary p-1 ${
            twoFactorMethods.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          {twoFactorMethods.map((item) => {
            const Icon = item.key === 'authenticator' ? KeyRound : item.key === 'email' ? Mail : Smartphone;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => switchTwoFactorMethod(item.key)}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium transition-all duration-200 ${
                  twoFactorMethod === item.key
                    ? 'bg-bg text-primary shadow-sm'
                    : 'text-fg-muted hover:text-fg'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      )}
      <div className="relative">
        <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
        <input
          type="text"
          value={twoFactorCode}
          onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder={twoFactorMethod === 'authenticator' ? '6 位验证器动态码' : '6 位验证码'}
          required
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          className={twoFactorMethod === 'authenticator' ? inputBase : `${inputBase} pr-28`}
        />
        {twoFactorMethod !== 'authenticator' && (
          <button
            type="button"
            onClick={sendTwoFactorCode}
            disabled={loading}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded border border-line px-2.5 py-1 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : '发送验证码'}
          </button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-fg-muted">
        {twoFactorNotice ||
          (twoFactorMethod === 'authenticator'
            ? '请输入 Authenticator 验证器中的 6 位验证码'
            : '请获取并输入邮箱或手机短信验证码')}
      </p>
    </div>
  );

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-bg-secondary">
      <div className="w-full max-w-sm anim-scale-in">
        <div className="rounded-lg border border-line bg-bg p-8 shadow-sm">
          <div className="text-center anim-fade-in-down">
            <CloudRain className="w-10 h-10 text-primary mx-auto" strokeWidth={1.5} />
            <h1 className="mt-3 text-xl font-bold">登录 RainyNest</h1>
          </div>

          {/* 安装向导跳转过来时的提示 */}
          {searchParams.get('installed') === '1' && (
            <p className="anim-fade-in-up mt-4 rounded border border-primary/30 bg-primary/5 px-3 py-2 text-center text-xs text-primary">
              安装完成 用刚设置的管理员账号登录
            </p>
          )}

          {/* 登录方式切换：对应消息通道关闭时不提供验证码登录 二次验证步骤中隐藏避免重复 */}
          {!twoFactorStep && showModeTabs && (
          <div className={`mt-6 grid ${tabCols} gap-1 rounded border border-line p-1`}>
            <button
              type="button"
              onClick={() => switchMode('password')}
              className={`rounded px-2 py-1.5 text-xs transition-all duration-200 sm:text-sm ${
                mode === 'password' ? 'bg-primary text-white' : 'text-fg-muted hover:text-fg'
              }`}
            >
              密码登录
            </button>
            {mailCodeEnabled && (
              <button
                type="button"
                onClick={() => switchMode('code')}
                className={`rounded px-2 py-1.5 text-xs transition-all duration-200 sm:text-sm ${
                  mode === 'code' ? 'bg-primary text-white' : 'text-fg-muted hover:text-fg'
                }`}
              >
                邮箱验证码
              </button>
            )}
            {smsCodeEnabled && (
              <button
                type="button"
                onClick={() => switchMode('sms')}
                className={`rounded px-2 py-1.5 text-xs transition-all duration-200 sm:text-sm ${
                  mode === 'sms' ? 'bg-primary text-white' : 'text-fg-muted hover:text-fg'
                }`}
              >
                短信验证码
              </button>
            )}
          </div>
          )}

          {mode === 'password' && (
            <form onSubmit={handlePasswordLogin} className="mt-6 space-y-4">
              {twoFactorStep ? (
                <>
                  {twoFactorCodeField}
                  <button
                    type="button"
                    onClick={cancelTwoFactor}
                    className="w-full text-xs text-fg-muted transition-colors hover:text-fg"
                  >
                    返回重新输入密码
                  </button>
                </>
              ) : (
                <>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="用户名或邮箱"
                      required
                      autoComplete="username"
                      className={inputBase}
                    />
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="密码"
                      required
                      autoComplete="current-password"
                      className={inputBase}
                    />
                  </div>

                </>
              )}

              {!twoFactorStep && (
                <div className="flex items-center justify-between gap-3">
                  {rememberCheckbox}
                  {(mailEnabled || smsEnabled) && (
                    <Link
                      href={
                        redirect !== '/'
                          ? `/forgot-password?redirect=${encodeURIComponent(redirect)}`
                          : '/forgot-password'
                      }
                      className="text-xs text-primary hover:underline"
                    >
                      忘记密码？
                    </Link>
                  )}
                </div>
              )}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : twoFactorStep ? '验证并登录' : '登 录'}
              </button>
            </form>
          )}

          {mode === 'authenticator' && authenticatorEnabled && (
            <form onSubmit={handleAuthenticatorLogin} className="mt-6 space-y-4">
              <p className="text-xs text-fg-muted">
                使用 Google Authenticator Microsoft Authenticator 等验证器应用生成的 6 位验证码登录
              </p>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="text"
                  value={authenticatorName}
                  onChange={(e) => setAuthenticatorName(e.target.value)}
                  placeholder="用户名或邮箱"
                  required
                  autoComplete="username"
                  className={inputBase}
                />
              </div>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="text"
                  value={authenticatorCode}
                  onChange={(e) => setAuthenticatorCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 位验证码"
                  required
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  className={inputBase}
                />
              </div>

              {!twoFactorStep && rememberCheckbox}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : '验证并登录'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('password')}
                className="w-full text-xs text-fg-muted transition-colors hover:text-fg"
              >
                返回密码登录
              </button>
            </form>
          )}

          {mode === 'code' && mailCodeEnabled && (
            <form onSubmit={handleCodeLogin} className="mt-6 space-y-4">
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="邮箱"
                  required
                  autoComplete="email"
                  className={inputBase}
                />
              </div>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 位验证码"
                  required
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  className={`${inputBase} pr-28`}
                />
                <button
                  type="button"
                  onClick={handleSendCode}
                  disabled={sending || countdown > 0}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded border border-line px-2.5 py-1 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sending && <Loader2 className="h-3 w-3 animate-spin" />}
                  {countdown > 0 ? `${countdown} 秒后重发` : '发送验证码'}
                </button>
              </div>

              {rememberCheckbox}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : '登录'}
              </button>
            </form>
          )}

          {mode === 'sms' && smsCodeEnabled && (
            <form onSubmit={handleSmsLogin} className="mt-6 space-y-4">
              <div className="relative">
                <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  placeholder="手机号"
                  required
                  inputMode="numeric"
                  maxLength={11}
                  autoComplete="tel"
                  className={inputBase}
                />
              </div>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                <input
                  type="text"
                  value={smsCode}
                  onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 位验证码"
                  required
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  className={`${inputBase} pr-28`}
                />
                <button
                  type="button"
                  onClick={handleSendSmsCode}
                  disabled={smsSending || smsCountdown > 0}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded border border-line px-2.5 py-1 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {smsSending && <Loader2 className="h-3 w-3 animate-spin" />}
                  {smsCountdown > 0 ? `${smsCountdown} 秒后重发` : '发送验证码'}
                </button>
              </div>

              {rememberCheckbox}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : '登录'}
              </button>
            </form>
          )}

          {mode === 'ldap' && ldapEnabled && (
            <form onSubmit={handleLdapLogin} className="mt-6 space-y-4">
              {twoFactorStep ? (
                <>
                  {twoFactorCodeField}
                </>
              ) : (
                <>
                  <p className="text-xs text-fg-muted">使用 LDAP 目录账号与密码登录</p>
                  <div className="relative">
                    <Server className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="LDAP 账号"
                      required
                      autoComplete="username"
                      className={inputBase}
                    />
                  </div>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="LDAP 密码"
                      required
                      autoComplete="current-password"
                      className={inputBase}
                    />
                  </div>
                </>
              )}

              {!twoFactorStep && rememberCheckbox}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : twoFactorStep ? '验证并登录' : 'LDAP 登录'}
              </button>
              <button
                type="button"
                onClick={() => switchMode('password')}
                className="w-full text-xs text-fg-muted transition-colors hover:text-fg"
              >
                返回密码登录
              </button>
            </form>
          )}

          {mode === 'plugin' && selectedPlugin && (
            <form onSubmit={(e) => handlePluginLogin(e, selectedPlugin)} className="mt-6 space-y-4">
              {selectedPlugin.description && (
                <p className="text-xs text-fg-muted">{selectedPlugin.description}</p>
              )}
              {twoFactorStep ? (
                <>
                  {twoFactorCodeField}
                </>
              ) : (
                pluginLoginFields.map((field) => (
                  <div key={field.key} className="relative">
                    {field.type === 'password' ? (
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    ) : (
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted" />
                    )}
                    <input
                      type={field.type === 'password' ? 'password' : 'text'}
                      value={pluginFormValues[field.key] ?? ''}
                      onChange={(e) =>
                        setPluginFields((prev) => ({
                          ...prev,
                          [selectedPlugin.id]: {
                            ...(prev[selectedPlugin.id] ?? {}),
                            [field.key]: e.target.value,
                          },
                        }))
                      }
                      placeholder={field.placeholder || field.label}
                      required={field.required !== false}
                      autoComplete={field.type === 'password' ? 'current-password' : 'username'}
                      className={inputBase}
                    />
                  </div>
                ))
              )}

              {!twoFactorStep && rememberCheckbox}

              {error && <p className="text-sm text-red-500 anim-fade-in">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded bg-primary text-white text-sm font-medium transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? '登录中...' : twoFactorStep ? '验证并登录' : `${selectedPlugin.title} 登录`}
              </button>
              <button
                type="button"
                onClick={() => switchMode('password')}
                className="w-full text-xs text-fg-muted transition-colors hover:text-fg"
              >
                返回密码登录
              </button>
            </form>
          )}

          {(ldapEnabled || (passkeyEnabled && passkeySupported) || authenticatorEnabled || hasOAuth) &&
            mode !== 'ldap' &&
            mode !== 'authenticator' &&
            mode !== 'plugin' &&
            !twoFactorStep && (
            <div className="mt-6">
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-line" />
                <span className="text-xs text-fg-muted">其他登录方式</span>
                <span className="h-px flex-1 bg-line" />
              </div>
              <div
                ref={oauthScrollRef}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  const el = oauthScrollRef.current;
                  if (!el) return;
                  oauthDragRef.current = {
                    down: true,
                    moved: false,
                    startX: e.clientX,
                    startLeft: el.scrollLeft,
                  };
                }}
                onClickCapture={(e) => {
                  if (oauthDragRef.current.moved) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                onDragStart={(e) => e.preventDefault()}
                className="scrollbar-none mt-3 flex cursor-grab touch-pan-x select-none overflow-x-auto px-1 py-1 active:cursor-grabbing"
              >
                {/* 内容不足一行时默认居中 超出宽度时可横向拖动滚动 */}
                <div className="mx-auto flex w-max shrink-0 items-center gap-4 sm:gap-6">
                {passkeyEnabled && passkeySupported && (
                  <button
                    type="button"
                    onClick={handlePasskeyLogin}
                    disabled={loading}
                    title="使用通行密钥登录"
                    aria-label="使用通行密钥登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      <Fingerprint className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      通行密钥
                    </span>
                  </button>
                )}
                {authenticatorEnabled && (
                  <button
                    type="button"
                    onClick={() => switchMode('authenticator')}
                    title="使用 Authenticator 验证器登录"
                    aria-label="使用 Authenticator 验证器登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      <KeyRound className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      验证器登录
                    </span>
                  </button>
                )}
                {ldapEnabled && (
                  <button
                    type="button"
                    onClick={() => switchMode('ldap')}
                    title="使用 LDAP 登录"
                    aria-label="使用 LDAP 登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      <Server className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      LDAP 登录
                    </span>
                  </button>
                )}
                {pluginProviders.map((provider) =>
                  provider.group === 'oauth2' ? (
                    <a
                      key={provider.id}
                      href={`/api/auth/plugin/${provider.slug}/${provider.key}/start?callbackUrl=${encodeURIComponent(redirect)}&remember=${rememberValue}`}
                      title={provider.description || `使用 ${provider.title} 登录`}
                      aria-label={`使用 ${provider.title} 登录`}
                      className="group flex shrink-0 flex-col items-center gap-1.5"
                    >
                      <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                        {provider.logo ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={provider.logo} alt="" className="h-5 w-5 rounded-full object-cover" />
                        ) : (
                          <Globe className="h-5 w-5" />
                        )}
                      </span>
                      <span className="max-w-[72px] truncate text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                        {provider.title}
                      </span>
                    </a>
                  ) : (
                    <button
                      key={provider.id}
                      type="button"
                      onClick={() => switchMode('plugin', provider.id)}
                      disabled={loading}
                      title={provider.description || `使用 ${provider.title} 登录`}
                      aria-label={`使用 ${provider.title} 登录`}
                      className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                    >
                      <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                        {provider.logo ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={provider.logo} alt="" className="h-5 w-5 rounded-full object-cover" />
                        ) : (
                          <Server className="h-5 w-5" />
                        )}
                      </span>
                      <span className="max-w-[72px] truncate text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                        {provider.title}
                      </span>
                    </button>
                  )
                )}
                {oauth?.github && (
                  <button
                    type="button"
                    onClick={() => handleOAuthLogin('github')}
                    disabled={loading}
                    title="使用 GitHub 登录"
                    aria-label="使用 GitHub 登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      <Github className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      GitHub
                    </span>
                  </button>
                )}
                {oauth?.google && (
                  <button
                    type="button"
                    onClick={() => handleOAuthLogin('google')}
                    disabled={loading}
                    title="使用 Google 登录"
                    aria-label="使用 Google 登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={BRAND_AUTH_ICONS.google} alt="" className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      Google
                    </span>
                  </button>
                )}
                {oauth?.wechat && (
                  <button
                    type="button"
                    onClick={() => handleOAuthLogin('wechat')}
                    disabled={loading}
                    title="使用微信登录"
                    aria-label="使用微信登录"
                    className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={BRAND_AUTH_ICONS.wechat} alt="" className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      微信
                    </span>
                  </button>
                )}
                {oauth?.custom?.map((provider) => (
                  <button
                    key={provider.slug}
                    type="button"
                    onClick={() => handleOAuthLogin(provider.slug)}
                    disabled={loading}
                    title={`使用 ${provider.displayName} 登录`}
                    aria-label={`使用 ${provider.displayName} 登录`}
                    className="group flex shrink-0 flex-col items-center gap-1.5 disabled:opacity-60"
                  >
                    <span className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                      {provider.logoUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={provider.logoUrl}
                          alt=""
                          className="h-5 w-5 rounded-full object-cover"
                        />
                      ) : (
                        <Globe className="h-5 w-5" />
                      )}
                    </span>
                    <span className="max-w-[72px] truncate text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                      {provider.displayName}
                    </span>
                  </button>
                ))}
                {oauth?.more?.map((provider) => {
                  const brandIcon = BRAND_AUTH_ICONS[provider.id];
                  return (
                    <a
                      key={provider.id}
                      href={`/api/auth/social/start/${provider.id}?callbackUrl=${encodeURIComponent(redirect)}&remember=${rememberValue}`}
                      title={`使用 ${provider.title} 登录`}
                      aria-label={`使用 ${provider.title} 登录`}
                      className="group flex shrink-0 flex-col items-center gap-1.5"
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-bg text-fg-muted transition-all duration-200 group-hover:scale-105 group-hover:border-primary/50 group-hover:text-primary group-active:scale-95">
                        {brandIcon ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={brandIcon} alt="" className="h-5 w-5" />
                        ) : (
                          <Globe className="h-5 w-5" />
                        )}
                      </span>
                      <span className="max-w-[72px] truncate text-[11px] text-fg-muted transition-colors group-hover:text-primary">
                        {provider.title}
                      </span>
                    </a>
                  );
                })}
                </div>
              </div>
            </div>
          )}

          {allowRegister && (
            <p
              className="mt-6 border-t border-line pt-4 text-center text-sm text-fg-muted anim-fade-in"
              style={{ animationDelay: '0.2s' }}
            >
              还没有账号？
              <Link
                href={
                  redirect !== '/'
                    ? `/register?redirect=${encodeURIComponent(redirect)}`
                    : '/register'
                }
                className="text-primary hover:underline ml-1"
              >
                去注册
              </Link>
            </p>
          )}
        </div>
      </div>
      {captchaGate.dialog}
    </div>
  );
}
