// lib/link/contact.ts — 用户联系方式变更后同步其名下友链
import 'server-only';
import { db } from '@/lib/prisma';

/**
 * 把用户当前的联系邮箱 / 手机同步到其归属友链（ownerUserId 指向该用户的那些）。
 * 优先用邮箱，没有邮箱才用手机；两者都没有时保持原值，
 * 避免把管理员手填的其它联系方式（Telegram / 微信）清掉。
 */
export async function syncLinkContactForUser(userId: string): Promise<void> {
  try {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { email: true, phone: true },
    });
    const contact = user?.email || user?.phone;
    if (!contact) return;
    await db.link.updateMany({ where: { ownerUserId: userId }, data: { contact } });
  } catch (err) {
    // 同步失败不影响用户资料更新本身
    console.error('[Link] 同步友链联系方式失败:', err);
  }
}
