// lib/upload/sign.ts — 私有附件的签名地址（Server-only）
// 私有附件（Attachment.visibility=private）不允许直接访问，
// 必须带 ?exp=<过期时间戳>&sig=<HMAC> 才能读取，链接由后台按需签发。
// 密钥优先取环境变量 UPLOAD_SIGN_SECRET，否则使用后台自动生成并持久化的密钥。
import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/prisma';
import { getSiteSetting, saveSiteSetting } from '@/lib/site';

const SECRET_KEY = Symbol.for('rainynest.uploadSignSecret');
const g = globalThis as unknown as { [SECRET_KEY]?: string };

/** 读取签名密钥：环境变量 → 数据库 → 首次自动生成并写回设置 */
export async function getSignSecret(): Promise<string> {
  const envSecret = (process.env.UPLOAD_SIGN_SECRET || '').trim();
  if (envSecret) return envSecret;
  if (g[SECRET_KEY]) return g[SECRET_KEY] as string;

  const site = await getSiteSetting();
  if (site.uploadSignSecret) {
    g[SECRET_KEY] = site.uploadSignSecret;
    return site.uploadSignSecret;
  }

  const generated = randomBytes(32).toString('hex');
  try {
    await saveSiteSetting({ uploadSignSecret: generated });
  } catch (err) {
    console.error('[upload] 保存签名密钥失败:', err);
  }
  g[SECRET_KEY] = generated;
  return generated;
}

/** 用给定密钥计算签名（中间件同步校验用） */
export function computeSignature(secret: string, pathname: string, exp: number): string {
  return createHmac('sha256', secret).update(`${pathname}:${exp}`).digest('hex');
}

/** 校验签名：路径、过期时间、签名三者必须匹配，且使用常量时间比较 */
export function verifySignature(
  secret: string,
  pathname: string,
  exp: string | null,
  sig: string | null
): boolean {
  if (!secret || !exp || !sig) return false;
  const expires = Number(exp);
  if (!Number.isFinite(expires) || expires <= Date.now()) return false;
  const expected = computeSignature(secret, pathname, Math.trunc(expires));
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 生成带签名的访问地址（站内相对地址，ttl 默认 1 小时） */
export async function signUploadUrl(url: string, ttlSeconds = 3600): Promise<string> {
  const secret = await getSignSecret();
  const pathname = url.split('?')[0];
  const exp = Math.trunc(Date.now() / 1000) * 1000 + Math.max(60, ttlSeconds) * 1000;
  const sig = computeSignature(secret, pathname, exp);
  return `${pathname}?exp=${exp}&sig=${sig}`;
}

/** 当前是否有签名密钥可读（避免每次访问都写库） */
export async function hasSignSecret(): Promise<boolean> {
  if ((process.env.UPLOAD_SIGN_SECRET || '').trim()) return true;
  if (g[SECRET_KEY]) return true;
  return Boolean((await getSiteSetting()).uploadSignSecret);
}

/** 附件记录里是否标记为私有（中间件按请求路径判断） */
export async function isPrivateUploadPath(pathname: string): Promise<boolean> {
  try {
    const row = await db.attachment.findFirst({
      where: { url: pathname, visibility: 'private' },
      select: { id: true },
    });
    return Boolean(row);
  } catch {
    // 数据库不可用时按公开处理，避免整站附件无法访问
    return false;
  }
}
