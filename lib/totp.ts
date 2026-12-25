// lib/totp.ts — Authenticator 验证器（TOTP）密钥生成、校验与二维码渲染
import 'server-only';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

const ISSUER_FALLBACK = 'RainyNest';

export function generateTotpSecret(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

export function buildTotp(options: { secret: string; label: string; issuer?: string }): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: options.issuer || ISSUER_FALLBACK,
    label: options.label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(options.secret),
  });
}

export function buildTotpUri(options: { secret: string; label: string; issuer?: string }): string {
  return buildTotp(options).toString();
}

/** 校验 6 位 TOTP 验证码 允许前后各 1 个时间窗口的时钟偏差；返回命中的时间步（用于防重放） */
export function verifyTotpCodeStep(secret: string, rawCode: string): number | null {
  const token = (rawCode || '').replace(/\D/g, '');
  if (token.length !== 6) return null;
  try {
    const totp = buildTotp({ secret, label: 'verify' });
    const delta = totp.validate({ token, window: 1 });
    if (delta === null) return null;
    const period = totp.period || 30;
    return Math.floor(Date.now() / 1000 / period) + delta;
  } catch {
    return null;
  }
}

/** 校验 6 位 TOTP 验证码 允许前后各 1 个时间窗口的时钟偏差 */
export function verifyTotpCode(secret: string, rawCode: string): boolean {
  return verifyTotpCodeStep(secret, rawCode) !== null;
}

/** 生成可直接用于 img src 的二维码 Data URL */
export async function renderTotpQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
}
