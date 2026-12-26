// lib/user-audit.ts — 后台用户操作审计（服务端 best-effort，写失败不影响主流程）
import 'server-only';
import type { NextRequest } from 'next/server';
import { db } from './prisma';

/** 审计动作：与前端标签一一对应 */
export type UserAuditAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'enable'
  | 'disable'
  | 'reset-password'
  | 'assign-role'
  | 'site-owner'
  | 'revoke-session'
  | 'batch';

/** 读取请求来源 IP：与登录记录同一套头优先级 */
export function auditRequestIp(req: NextRequest): string {
  const header = (name: string) => req.headers.get(name)?.split(',')[0]?.trim() || '';
  return header('x-forwarded-for') || header('x-real-ip') || header('cf-connecting-ip') || '';
}

export interface UserAuditEntry {
  actorId?: string | null;
  actorName?: string | null;
  targetId?: string | null;
  targetName?: string | null;
  action: UserAuditAction;
  detail?: string | null;
  ip?: string | null;
}

/** 写入一条用户审计记录；失败只记日志，不阻断业务 */
export async function logUserAudit(entry: UserAuditEntry): Promise<void> {
  try {
    await db.userAuditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        actorName: entry.actorName ?? null,
        targetId: entry.targetId ?? null,
        targetName: entry.targetName ?? null,
        action: entry.action,
        detail: entry.detail ? entry.detail.slice(0, 500) : null,
        ip: entry.ip || null,
      },
    });
  } catch (err) {
    console.error('[user-audit] 写入失败:', err);
  }
}
