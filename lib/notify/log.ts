// lib/notify/log.ts — 邮件 / 短信发送记录落库（失败只记控制台，不影响业务）
import 'server-only';
import { db } from '../prisma';

export interface NotifyLogEntry {
  channel: 'MAIL' | 'SMS';
  scene?: string | null;
  // 收件邮箱或手机号
  target: string;
  // 邮件主题；短信为模板类型标签
  subject?: string | null;
  // 邮件正文 HTML/text；短信为 vars JSON
  body?: string | null;
  provider?: string | null;
  status: 'SENT' | 'FAILED';
  error?: string | null;
  messageId?: string | null;
}

export async function recordNotifyLog(entry: NotifyLogEntry): Promise<void> {
  try {
    await db.notifyLog.create({
      data: {
        channel: entry.channel,
        scene: entry.scene ?? null,
        target: entry.target.slice(0, 500),
        subject: entry.subject ? entry.subject.slice(0, 300) : null,
        body: entry.body ? entry.body.slice(0, 80000) : null,
        provider: entry.provider ?? null,
        status: entry.status,
        error: entry.error ? entry.error.slice(0, 1000) : null,
        messageId: entry.messageId ?? null,
      },
    });
  } catch (err) {
    console.error('[NotifyLog] 写入失败:', err);
  }
}
