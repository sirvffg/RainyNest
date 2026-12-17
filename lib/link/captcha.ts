// lib/link/captcha.ts — 友链申请验证码（复用评论验证码的签名 Cookie 机制）
import 'server-only';
import {
  createCaptcha,
  signCaptchaToken,
  verifyCaptchaToken,
  CAPTCHA_TTL_MS,
} from '@/lib/comment/captcha';

export const LINK_CAPTCHA_COOKIE = 'rn_link_captcha';
export const LINK_CAPTCHA_TYPE = 'ALPHANUMERIC';
export const LINK_CAPTCHA_TTL_SECONDS = Math.floor(CAPTCHA_TTL_MS / 1000);

/** 生成验证码图片与配套的签名 token */
export function issueLinkCaptcha(): { svg: string; token: string } {
  const { svg, answer } = createCaptcha(LINK_CAPTCHA_TYPE, 4, 10);
  return { svg, token: signCaptchaToken(LINK_CAPTCHA_TYPE, answer) };
}

/** 校验访客输入；返回错误文案或 null */
export function verifyLinkCaptcha(token: string | undefined, input: string | undefined): string | null {
  if (!input) return '请填写验证码';
  // 字母数字混合验证码按忽略大小写校验（token 内答案统一存小写）
  return verifyCaptchaToken(token, LINK_CAPTCHA_TYPE, input, true);
}
