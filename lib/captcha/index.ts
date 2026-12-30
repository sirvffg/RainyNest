// lib/captcha/index.ts — 全站通用人机验证（图形字符 / 算术 / Cloudflare Turnstile）
// 总开关在「设置 → 安全验证」，每个业务场景还有独立开关（在各自设置页里）
// 只有「总开关 && 场景开关」同时打开时才需要验证。插件可通过 ctx.captcha 登记自己的场景。
import 'server-only';
import type { SiteSetting } from '@prisma/client';
import {
  createCaptcha,
  signCaptchaToken,
  verifyCaptchaToken,
  verifyTurnstile,
  CAPTCHA_TTL_MS,
} from '@/lib/comment/captcha';
import { getSiteSetting } from '@/lib/site';
import { listPluginCaptchaScenes } from './scene-store';

export const CAPTCHA_COOKIE = 'rn_captcha';
export const CAPTCHA_TTL_SECONDS = Math.floor(CAPTCHA_TTL_MS / 1000);

export type CaptchaMode = 'ALPHANUMERIC' | 'ARITHMETIC' | 'TURNSTILE';

/** 场景描述：source 为 plugin 的由插件在启动时登记 */
export interface CaptchaSceneInfo {
  id: string;
  label: string;
  description?: string;
  source: 'core' | 'plugin';
  enabled: boolean;
}

/** 内置场景：id + 文案 + 对应的场景开关字段 */
const CORE_SCENES: Array<{
  id: string;
  label: string;
  description: string;
  key:
    | 'linkApplyCaptchaEnabled'
    | 'commentCaptchaEnabled'
    | 'guestbookCaptchaEnabled'
    | 'loginCaptchaEnabled'
    | 'registerCaptchaEnabled'
    | 'forgotPasswordCaptchaEnabled'
    | 'banAppealCaptchaEnabled';
}> = [
  {
    id: 'link-apply',
    label: '友链申请',
    description: '前台友链页申请表单与友链申请小组件',
    key: 'linkApplyCaptchaEnabled',
  },
  {
    id: 'comment',
    label: '评论提交',
    description: '文章 页面 友链页的评论表单',
    key: 'commentCaptchaEnabled',
  },
  {
    id: 'guestbook',
    label: '留言板',
    description: '前台留言板的留言表单',
    key: 'guestbookCaptchaEnabled',
  },
  {
    id: 'login',
    label: '登录',
    description: '密码登录与发送登录验证码',
    key: 'loginCaptchaEnabled',
  },
  {
    id: 'register',
    label: '注册',
    description: '注册提交与发送注册验证码',
    key: 'registerCaptchaEnabled',
  },
  {
    id: 'forgot-password',
    label: '忘记密码',
    description: '找回密码发送重置验证码',
    key: 'forgotPasswordCaptchaEnabled',
  },
  {
    id: 'ban-appeal',
    label: '封禁申诉',
    description: '被封禁的 IP 或账号提交申诉表单',
    key: 'banAppealCaptchaEnabled',
  },
];

export interface CaptchaConfig {
  enabled: boolean;
  type: CaptchaMode;
  length: number;
  arithmeticRange: number;
  caseSensitive: boolean;
  siteKey: string;
  secret: string;
}

/** 场景是否已登记（内置注册表或插件登记）；未登记场景不能签发也不能校验 */
export function isCaptchaSceneRegistered(scene: string): boolean {
  return CORE_SCENES.some((s) => s.id === scene) || listPluginCaptchaScenes().some((s) => s.id === scene);
}

/** 人机验证是否已正确配置（Turnstile 必须同时配置 Site Key 与 Secret Key） */
export function isCaptchaConfigured(site: SiteSetting): boolean {
  const type: CaptchaMode =
    site.captchaType === 'ARITHMETIC'
      ? 'ARITHMETIC'
      : site.captchaType === 'TURNSTILE'
        ? 'TURNSTILE'
        : 'ALPHANUMERIC';
  if (type === 'TURNSTILE') {
    return Boolean(site.turnstileSiteKey?.trim() && site.turnstileSecretKey?.trim());
  }
  return true;
}

/**
 * 场景是否启用：总开关 + 场景开关。
 * Turnstile 密钥缺失时必须保持启用并让校验报配置错误，不能静默放行（失败关闭）。
 */
function sceneEnabled(site: SiteSetting, scene: string): boolean {
  if (!site.captchaEnabled) return false;
  const core = CORE_SCENES.find((s) => s.id === scene);
  if (core) return Boolean(site[core.key]);
  return isCaptchaSceneRegistered(scene);
}

/** 场景是否启用人机验证（供前端探测是否需要弹出验证弹窗，不签发验证码） */
export async function isSceneCaptchaEnabled(scene: string): Promise<boolean> {
  if (!isCaptchaSceneRegistered(scene)) return false;
  const site = await getSiteSetting();
  return sceneEnabled(site, scene);
}

/** 读取后台配置（不含场景开关） */
export async function getCaptchaConfig(): Promise<CaptchaConfig> {
  const site = await getSiteSetting();
  const type: CaptchaMode =
    site.captchaType === 'ARITHMETIC'
      ? 'ARITHMETIC'
      : site.captchaType === 'TURNSTILE'
        ? 'TURNSTILE'
        : 'ALPHANUMERIC';
  return {
    enabled: site.captchaEnabled,
    type,
    length: site.captchaLength || 4,
    arithmeticRange: site.captchaArithmeticRange || 10,
    caseSensitive: site.captchaCaseSensitive,
    siteKey: site.turnstileSiteKey?.trim() || '',
    secret: site.turnstileSecretKey?.trim() || '',
  };
}

/** 列出所有已登记场景（设置页展示用） */
export async function listCaptchaScenes(): Promise<CaptchaSceneInfo[]> {
  const site = await getSiteSetting();
  const active = Boolean(site.captchaEnabled && isCaptchaConfigured(site));
  const core: CaptchaSceneInfo[] = CORE_SCENES.map((s) => ({
    id: s.id,
    label: s.label,
    description: s.description,
    source: 'core',
    enabled: Boolean(active && site[s.key]),
  }));
  const plugins: CaptchaSceneInfo[] = listPluginCaptchaScenes().map((s) => ({
    id: s.id,
    label: s.label,
    description: s.description,
    source: 'plugin',
    enabled: active,
  }));
  return [...core, ...plugins];
}

export type IssuedCaptcha =
  | { enabled: false; reason: 'unregistered' | 'disabled' }
  | { enabled: true; type: 'TURNSTILE'; siteKey: string }
  | { enabled: true; type: 'ALPHANUMERIC' | 'ARITHMETIC'; svg: string; token: string };

/** 为某个场景签发验证码；未登记场景直接拒绝，未启用返回 enabled: false */
export async function issueCaptcha(scene: string): Promise<IssuedCaptcha> {
  if (!isCaptchaSceneRegistered(scene)) return { enabled: false, reason: 'unregistered' };

  const site = await getSiteSetting();
  if (!sceneEnabled(site, scene)) return { enabled: false, reason: 'disabled' };

  const config = await getCaptchaConfig();
  if (config.type === 'TURNSTILE') {
    return { enabled: true, type: 'TURNSTILE', siteKey: config.siteKey };
  }

  const { svg, answer } = createCaptcha(config.type, config.length, config.arithmeticRange);
  return { enabled: true, type: config.type, svg, token: signCaptchaToken(config.type, answer, scene) };
}

/**
 * 校验某个场景的验证码：返回错误文案，通过返回 null
 * 总开关或场景开关关闭时直接放行
 */
export async function verifyCaptcha(options: {
  scene: string;
  token?: string | null;
  input?: string | null;
  turnstileToken?: string | null;
  ip?: string;
}): Promise<string | null> {
  // 必须先登记场景才能校验，未登记一律拒绝，避免绕过验证
  if (!isCaptchaSceneRegistered(options.scene)) return '人机验证场景未登记';

  const site = await getSiteSetting();
  if (!sceneEnabled(site, options.scene)) return null;

  const config = await getCaptchaConfig();

  if (config.type === 'TURNSTILE') {
    if (!config.secret) return '站点未配置 Turnstile 密钥 请联系管理员';
    const ok = await verifyTurnstile(config.secret, options.turnstileToken || '', options.ip);
    return ok ? null : '人机验证未通过 请重试';
  }

  if (!options.input) return '请填写验证码';
  // 字符验证码按后台设置决定是否区分大小写
  return verifyCaptchaToken(
    options.token || undefined,
    config.type,
    options.input,
    !config.caseSensitive,
    options.scene
  );
}
