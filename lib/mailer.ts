// lib/mailer.ts — 统一邮件发送入口（SMTP / HTTP API 两种通道）
// 插件 notifier 扩展点可以替换/增强这个实现
import nodemailer from 'nodemailer';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { getSiteSetting } from './site';
import { sendAliyunMail } from './cloud/aliyun';
import { sendTencentMail } from './cloud/tencent';

let transporter: nodemailer.Transporter | null = null;
// 配置签名：后台改完 SMTP 参数后自动重建连接，无需重启服务
let transportSig = '';

// 用系统解析器解析 SMTP 域名后再交给 nodemailer，避免其内置 dns.resolve4 在代理/假 IP 环境下取到不可达地址
async function resolveSmtpHost(host: string): Promise<{ host: string; servername?: string }> {
  if (isIP(host)) return { host };
  try {
    const addresses = await lookup(host, { all: true });
    const picked = addresses.find((a) => a.family === 4) || addresses[0];
    if (picked?.address) return { host: picked.address, servername: host };
  } catch {
    // 解析失败时交给 nodemailer 自行处理
  }
  return { host };
}

// 懒加载 SMTP 连接（第一次发邮件时才初始化）
async function getTransporter() {
  const site = await getSiteSetting();
  if (!site?.smtpHost) {
    throw new Error('SMTP 未配置，请在后台系统设置里填写 SMTP 信息');
  }

  const target = await resolveSmtpHost(site.smtpHost);
  const sig = [site.smtpHost, target.host, site.smtpPort ?? 587, site.smtpUser ?? '', site.smtpPass ?? ''].join('|');
  if (transporter && transportSig === sig) return transporter;

  transporter = nodemailer.createTransport({
    host: target.host,
    port: site.smtpPort || 587,
    secure: (site.smtpPort || 587) === 465,
    auth: site.smtpUser
      ? { user: site.smtpUser, pass: site.smtpPass ?? undefined }
      : undefined,
    ...(target.servername ? { tls: { servername: target.servername } } : {}),
  });
  transportSig = sig;

  return transporter;
}

// 组装发件人：配置了显示名称时输出 "名称" <邮箱>，并剔除会破坏邮件头的字符
function formatFrom(address: string, name?: string | null): string {
  const addr = address.trim();
  if (!addr) return addr;
  const display = (name || '').replace(/[\r\n"<>]/g, '').trim();
  return display ? `"${display}" <${addr}>` : addr;
}

// HTTP API 发件：通用 JSON 接口（兼容 Resend 等），POST { from, to, subject, html, text }
async function sendViaApi(
  site: Awaited<ReturnType<typeof getSiteSetting>>,
  to: string | string[],
  opts: { subject: string; html?: string; text?: string; replyTo?: string }
): Promise<{ ok: true; messageId?: string } | { ok: false; error: string }> {
  const url = site.mailApiUrl?.trim();
  if (!url) return { ok: false, error: 'API 发件接口地址未配置' };
  const from = formatFrom(
    site.mailApiFrom?.trim() || site.smtpFrom?.trim() || site.smtpUser?.trim() || '',
    site.mailFromName
  );
  if (!from) return { ok: false, error: 'API 发件人地址未配置' };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(site.mailApiKey ? { Authorization: `Bearer ${site.mailApiKey}` } : {}),
      },
      body: JSON.stringify({
        from,
        to: Array.isArray(to) ? to : [to],
        subject: opts.subject,
        html: opts.html,
        text: opts.text ?? (opts.html ? undefined : opts.subject),
        reply_to: opts.replyTo,
      }),
    });
    const raw = await res.text();
    if (!res.ok) {
      console.error(`[Mailer] ✗ API ${res.status}: ${raw.slice(0, 300)}`);
      return { ok: false, error: `接口返回 ${res.status} ${raw.slice(0, 200)}` };
    }
    let messageId: string | undefined;
    try {
      messageId = (JSON.parse(raw) as { id?: string }).id;
    } catch {
      messageId = undefined;
    }
    return { ok: true, messageId };
  } catch (err) {
    console.error('[Mailer] ✗ API 请求失败:', err);
    return { ok: false, error: (err as Error).message };
  }
}

// 云厂商发件：阿里云邮件推送 / 腾讯云邮件推送
async function sendViaCloud(
  site: Awaited<ReturnType<typeof getSiteSetting>>,
  to: string | string[],
  opts: { subject: string; html?: string; text?: string }
): Promise<{ ok: true; messageId?: string } | { ok: false; error: string }> {
  try {
    if (site.mailProvider === 'aliyun') {
      if (!site.aliyunAccessKeyId || !site.aliyunAccessKeySecret || !site.aliyunMailAccount) {
        return { ok: false, error: '阿里云邮件推送未配置（AccessKey 与发信地址）' };
      }
      await sendAliyunMail(
        {
          accessKeyId: site.aliyunAccessKeyId,
          accessKeySecret: site.aliyunAccessKeySecret,
          accountName: site.aliyunMailAccount,
          fromName: site.mailFromName,
        },
        Array.isArray(to) ? to.join(',') : to,
        opts
      );
      return { ok: true };
    }

    if (site.mailProvider === 'tencent') {
      if (!site.tencentSecretId || !site.tencentSecretKey || !site.tencentMailFrom) {
        return { ok: false, error: '腾讯云邮件推送未配置（SecretId / SecretKey / 发件人）' };
      }
      await sendTencentMail(
        {
          secretId: site.tencentSecretId,
          secretKey: site.tencentSecretKey,
          from: formatFrom(site.tencentMailFrom, site.mailFromName),
          region: site.tencentRegion,
        },
        to,
        opts
      );
      return { ok: true };
    }

    return { ok: false, error: '未知的发件通道' };
  } catch (err) {
    console.error('[Mailer] ✗ 云厂商发件失败:', err);
    return { ok: false, error: (err as Error).message };
  }
}

async function sendMailCore(
  to: string | string[],
  opts: { subject: string; html?: string; text?: string; replyTo?: string; scene?: string }
) {
  // 总开关关闭时直接跳过，避免无效连接与服务商调用
  const setting = await getSiteSetting();
  if (setting.mailEnabled === false) {
    return { ok: false, error: '邮件通知已关闭' };
  }

  // 插件 notifier 扩展点优先（邮件/Webhook/短信等自定义通道）
  try {
    const { getPluginNotifier } = await import('./plugin/engine');
    const notifier = await getPluginNotifier();
    if (notifier) {
      const r = await notifier.send({ to, ...opts });
      if (r.ok) return { ok: true, messageId: r.messageId };
    }
  } catch { /* 插件系统未就绪 → 回退内置通道 */ }

  const site = await getSiteSetting();
  const target = Array.isArray(to) ? to.join(', ') : to;

  // HTTP API 通道
  if (site.mailProvider === 'api') {
    const result = await sendViaApi(site, to, opts);
    if (result.ok) {
      console.log(`[Mailer] ✓ API sent to ${target}${result.messageId ? ` (${result.messageId})` : ''}`);
      return { ok: true, messageId: result.messageId };
    }
    return { ok: false, error: result.error };
  }

  // 云厂商通道
  if (site.mailProvider === 'aliyun' || site.mailProvider === 'tencent') {
    const result = await sendViaCloud(site, to, opts);
    if (result.ok) {
      console.log(`[Mailer] ✓ ${site.mailProvider} sent to ${target}`);
      return { ok: true };
    }
    return { ok: false, error: result.error };
  }

  try {
    const t = await getTransporter();

    const info = await t.sendMail({
      from: formatFrom(site?.smtpFrom || site?.email || 'rainynest@localhost', site?.mailFromName),
      to: Array.isArray(to) ? to.join(', ') : to,
      subject: opts.subject,
      html: opts.html,
      text: opts.text,
      replyTo: opts.replyTo,
    });

    console.log(`[Mailer] ✓ Sent to ${target} (${info.messageId})`);
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error('[Mailer] ✗ Failed:', err);
    return { ok: false, error: (err as Error).message };
  }
}

// 业务场景通知统一走 lib/notify（邮件 + 短信双通道），这里只保留底层发件能力

// 对外入口：统一发送并落一条通知记录（成功/失败都记）
export async function sendMail(
  to: string | string[],
  opts: { subject: string; html?: string; text?: string; replyTo?: string; scene?: string }
) {
  const result = await sendMailCore(to, opts);
  // 邮件总开关关闭属于预期跳过，不写入记录
  if (!result.ok && result.error === '邮件通知已关闭') return result;
  try {
    const site = await getSiteSetting();
    const { recordNotifyLog } = await import('./notify/log');
    void recordNotifyLog({
      channel: 'MAIL',
      scene: opts.scene ?? null,
      target: Array.isArray(to) ? to.join(', ') : to,
      subject: opts.subject,
      body: opts.html || opts.text || null,
      provider: site.mailProvider,
      status: result.ok ? 'SENT' : 'FAILED',
      error: result.ok ? null : result.error,
      messageId: result.ok ? result.messageId : null,
    });
  } catch {
    // 记录失败不影响发信结果
  }
  return result;
}

// 发件通道连通性测试（后台"保存并测试"按钮调用）
export async function testMailChannel(): Promise<{ ok: boolean; message: string }> {
  const site = await getSiteSetting();

  // SMTP 只验证连接；其余通道给发件人自己发一封探测邮件
  if (site.mailProvider !== 'smtp') {
    if (site.mailProvider === 'api' && !site.mailApiUrl?.trim()) {
      return { ok: false, message: 'API 发件接口地址未填写' };
    }
    const self =
      (site.mailProvider === 'aliyun' ? site.aliyunMailAccount : undefined) ||
      (site.mailProvider === 'tencent' ? site.tencentMailFrom : undefined) ||
      site.mailApiFrom ||
      site.smtpFrom ||
      site.smtpUser ||
      '';
    if (!self) return { ok: false, message: '发件人地址未填写' };

    const result = await sendMail(self, {
      subject: '【RainyNest】发件通道测试',
      text: '这是一封发件通道连通性测试邮件 收到说明通道可用',
    });
    return result.ok
      ? { ok: true, message: '发件成功 请查收发件邮箱' }
      : { ok: false, message: result.error ?? '发件失败' };
  }

  try {
    const t = await getTransporter();
    await t.verify();
    return { ok: true, message: 'SMTP 连接成功' };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
