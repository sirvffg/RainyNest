// lib/upload/provider-state.ts — 存储提供者运行状态（内存 + 数据库双写）
// 内存负责热路径判断（冷却），数据库负责重启后与多实例之间的可见性；
// 写库失败只记日志，不能因为状态记录影响上传主流程。
import 'server-only';
import { db } from '@/lib/prisma';

export interface ProviderStateRecord {
  key: string;
  coolingUntil: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  lastSuccessAt: Date | null;
}

const memory = new Map<string, ProviderStateRecord>();

/** 读内存，未命中返回空状态 */
export function getProviderState(key: string): ProviderStateRecord {
  return (
    memory.get(key) ?? {
      key,
      coolingUntil: null,
      lastError: null,
      lastErrorAt: null,
      lastSuccessAt: null,
    }
  );
}

/** 是否处于冷却期 */
export function isCoolingDownKey(key: string): boolean {
  const state = memory.get(key);
  if (!state?.coolingUntil) return false;
  if (Date.now() >= state.coolingUntil.getTime()) {
    state.coolingUntil = null;
    return false;
  }
  return true;
}

/** 合并写入内存并持久化；不等待数据库结果，避免拖慢上传 */
export function saveProviderState(key: string, patch: Partial<Omit<ProviderStateRecord, 'key'>>): void {
  const next: ProviderStateRecord = { ...getProviderState(key), ...patch, key };
  memory.set(key, next);
  void db.providerState
    .upsert({
      where: { key },
      create: {
        key,
        coolingUntil: next.coolingUntil,
        lastError: next.lastError,
        lastErrorAt: next.lastErrorAt,
        lastSuccessAt: next.lastSuccessAt,
      },
      update: {
        coolingUntil: next.coolingUntil,
        lastError: next.lastError,
        lastErrorAt: next.lastErrorAt,
        lastSuccessAt: next.lastSuccessAt,
      },
    })
    .catch((err) => console.error('[upload] 持久化存储提供者状态失败:', err));
}

/** 从数据库读取全部状态（后台展示 / 多实例同步用） */
export async function loadProviderStates(): Promise<Map<string, ProviderStateRecord>> {
  try {
    const rows = await db.providerState.findMany();
    for (const row of rows) {
      // 数据库是持久层，内存可能更新：以更新时间较新的为准（内存没有 updatedAt，按非空合并）
      const current = memory.get(row.key);
      const record: ProviderStateRecord = {
        key: row.key,
        coolingUntil: row.coolingUntil,
        lastError: row.lastError,
        lastErrorAt: row.lastErrorAt,
        lastSuccessAt: row.lastSuccessAt,
      };
      if (current) {
        record.coolingUntil = current.coolingUntil ?? record.coolingUntil;
        record.lastError = current.lastError ?? record.lastError;
        record.lastErrorAt = current.lastErrorAt ?? record.lastErrorAt;
        record.lastSuccessAt = current.lastSuccessAt ?? record.lastSuccessAt;
      }
      memory.set(row.key, record);
    }
  } catch (err) {
    console.error('[upload] 读取存储提供者状态失败:', err);
  }
  return memory;
}
