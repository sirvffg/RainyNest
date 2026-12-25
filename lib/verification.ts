// lib/verification.ts — 邮箱/手机验证码签发与校验
// 规则：6 位数字、5 分钟有效、60 秒发送间隔、校验成功后一次性消费
// 发送统一走 lib/notify 通用通知层（邮件 / 短信通道由站点设置决定）
import { randomInt, timingSafeEqual } from 'node:crypto';
import { db } from './prisma';
import { getSiteSetting } from './site';
import { sendCode } from './notify';
import { isMailChannelEnabled, isSmsChannelEnabled } from './notify/inbox';
import { normalizePhone } from './sms';

export type VerificationChannel = 'EMAIL' | 'PHONE';
export type VerificationPurpose = 'LOGIN' | 'REGISTER' | 'RESET' | 'BIND' | 'REAUTH';

const CODE_TTL_MS = 5 * 60 * 1000; // 验证码有效期 5 分钟
const SEND_INTERVAL_MS = 60 * 1000; // 同一目标 60 秒内只能发送一次
const MAX_VERIFY_ATTEMPTS = 5; // 单条验证码最多允许输错 5 次

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 生成 6 位数字验证码（保留前导 0） */
function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** 归一化验证码目标：邮箱统一小写，手机号统一 11 位 */
export function normalizeVerificationTarget(raw: string, channel: VerificationChannel): string {
  return channel === 'PHONE' ? normalizePhone(raw.trim()) ?? '' : raw.trim().toLowerCase();
}

/** 签发验证码并发送（邮箱 / 手机两条通道） */
export async function sendVerificationCode(options: {
  target: string;
  channel?: VerificationChannel;
  purpose?: VerificationPurpose;
}): Promise<{ ok: true; expiresIn: number }> {
  const channel = options.channel ?? 'EMAIL';
  const purpose = options.purpose ?? 'LOGIN';
  const site = await getSiteSetting();

  // 手机号先标准化，邮箱统一小写，数据库里保持一致
  let target = (options.target || '').trim();
  if (channel === 'PHONE') {
    const phone = normalizePhone(target);
    if (!phone) throw new Error('手机号格式不正确');
    target = phone;
    if (!isSmsChannelEnabled(site)) {
      throw new Error('短信通道未开启，请先在后台系统设置的通知里开启短信并选择服务商');
    }
  } else {
    target = target.toLowerCase();
    if (!target) throw new Error('请填写接收验证码的邮箱');
    if (!EMAIL_RE.test(target)) throw new Error('邮箱格式不正确');
    if (!isMailChannelEnabled(site)) {
      throw new Error('邮件通道未开启，请先在后台系统设置的通知里开启邮件');
    }
  }

  // 发送限频：同一目标 + 用途在 60 秒内只允许发送一次
  const last = await db.verificationCode.findFirst({
    where: { target, purpose },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (last) {
    const elapsed = Date.now() - last.createdAt.getTime();
    if (elapsed < SEND_INTERVAL_MS) {
      const wait = Math.ceil((SEND_INTERVAL_MS - elapsed) / 1000);
      throw new Error(`发送过于频繁，请 ${wait} 秒后再试`);
    }
  }

  // 顺手清理过期验证码，避免表无限增长
  await db.verificationCode.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {});

  // 新验证码签发后旧验证码立即失效，避免多个验证码同时有效
  await db.verificationCode
    .updateMany({
      where: { target, channel, purpose, usedAt: null },
      data: { usedAt: new Date() },
    })
    .catch(() => {});

  const code = generateCode();
  const created = await db.verificationCode.create({
    data: {
      target,
      channel,
      purpose,
      code,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
    select: { id: true },
  });

  const result = await sendCode(channel === 'PHONE' ? 'sms' : 'mail', target, code);
  const sent = channel === 'PHONE' ? result.sms : result.mail;
  if (!sent?.ok) {
    // 发送失败则删除记录，允许立即重新发送
    await db.verificationCode.delete({ where: { id: created.id } }).catch(() => {});
    const label = channel === 'PHONE' ? '验证码短信' : '验证码邮件';
    throw new Error(sent?.error ? `${label}发送失败：${sent.error}` : `${label}发送失败，请检查通知通道配置`);
  }

  return { ok: true, expiresIn: CODE_TTL_MS / 1000 };
}

/** 常量时间比较验证码字符串 */
function codeEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  try {
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/** 校验验证码；校验通过后立即标记为已使用（一次性消费），失败次数超限后作废 */
export async function verifyCode(options: {
  target: string;
  code: string;
  channel?: VerificationChannel;
  purpose?: VerificationPurpose;
}): Promise<boolean> {
  const channel = options.channel ?? 'EMAIL';
  const purpose = options.purpose ?? 'LOGIN';
  const target = normalizeVerificationTarget(options.target || '', channel);
  const code = (options.code || '').replace(/\s+/g, '');

  if (!target || !code) return false;

  // 取该目标当前最新的一条有效验证码（新码签发时旧码已作废）
  const record = await db.verificationCode.findFirst({
    where: {
      target,
      channel,
      purpose,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, code: true, attempts: true },
  });
  if (!record) return false;

  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    await db.verificationCode
      .updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } })
      .catch(() => {});
    return false;
  }

  if (!codeEquals(record.code, code)) {
    const attempts = record.attempts + 1;
    await db.verificationCode
      .updateMany({
        where: { id: record.id, usedAt: null },
        data: {
          attempts,
          ...(attempts >= MAX_VERIFY_ATTEMPTS ? { usedAt: new Date() } : {}),
        },
      })
      .catch(() => {});
    return false;
  }

  // updateMany + usedAt 为空的条件保证并发下也只消费一次
  const consumed = await db.verificationCode.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  return consumed.count === 1;
}

/** 作废某目标某用途下所有未使用的验证码（重置密码 / 重发前使用） */
export async function invalidateVerificationCodes(options: {
  target: string;
  channel?: VerificationChannel;
  purpose?: VerificationPurpose;
}): Promise<void> {
  const channel = options.channel ?? 'EMAIL';
  const purpose = options.purpose ?? 'LOGIN';
  const target = normalizeVerificationTarget(options.target || '', channel);
  if (!target) return;
  await db.verificationCode
    .updateMany({
      where: { target, channel, purpose, usedAt: null },
      data: { usedAt: new Date() },
    })
    .catch(() => {});
}
