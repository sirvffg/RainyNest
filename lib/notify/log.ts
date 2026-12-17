// lib/notify/log.ts — 邮件发送记录落库（失败只记控制台，不影响业务）
import 'server-only';
import { db } from '../prisma';

export interface MailLogEntry {
  scene?: string | null;
  to: string;
  subject: string;
  provider?: string | null;
  status: 'SENT' | 'FAILED';
  error?: string | null;
  messageId?: string | null;
}

export async function recordMailLog(entry: MailLogEntry): Promise<void> {
  try {
    await db.mailLog.create({
      data: {
        scene: entry.scene ?? null,
        to: entry.to.slice(0, 500),
        subject: entry.subject.slice(0, 300),
        provider: entry.provider ?? null,
        status: entry.status,
        error: entry.error ? entry.error.slice(0, 1000) : null,
        messageId: entry.messageId ?? null,
      },
    });
  } catch (err) {
    console.error('[MailLog] 写入失败:', err);
  }
}
