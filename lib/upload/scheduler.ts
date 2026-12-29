// lib/upload/scheduler.ts — 附件生命周期定时任务（注册到系统级调度器）
// 三个任务都挂在 lib/scheduler 上，与其它 system 任务共用统一节拍：
//   1. 孤儿清理：上传后一直没被任何内容引用，超过保留期后移入回收站；
//   2. 回收站清理：进回收站超过保留期且仍无人引用，物理删除；
//   3. 删除失败重试：插件存储临时不可用导致的删除失败，按退避时间重试。
// 两个保留时长都在每次任务执行时读取后台「设置 → 附件」，改完立即对下一轮生效。
import 'server-only';
import { registerTask } from '@/lib/scheduler';
import { taskDetail } from '@/lib/scheduler/log';
import { getSiteSetting } from '@/lib/site';
import { cleanupStaleChunkSessions } from '@/lib/upload/chunk';
import {
  cleanupPendingAttachments,
  deleteAttachment,
  findAttachmentReferences,
  findOrphanAttachments,
  purgeTrashedAttachments,
  recalibrateStorageUsage,
  retryFailedDeletes,
} from '@/lib/upload/service';

export const ATTACHMENT_ORPHAN_TASK_ID = 'system:attachment-orphan-cleanup';
export const ATTACHMENT_TRASH_TASK_ID = 'system:attachment-trash-purge';
export const ATTACHMENT_RETRY_TASK_ID = 'system:attachment-delete-retry';
export const UPLOAD_CHUNK_TASK_ID = 'system:upload-chunk-cleanup';
export const ATTACHMENT_PENDING_TASK_ID = 'system:attachment-pending-cleanup';
export const STORAGE_USAGE_TASK_ID = 'system:storage-usage-calibrate';
export const REFERENCE_INDEX_TASK_ID = 'system:attachment-reference-index';

/** 删除失败重试单轮条数 */
const DELETE_RETRY_LIMIT = 20;

/** 孤儿清理单页扫描条数 */
const ORPHAN_SCAN_LIMIT = 200;

/** 孤儿清理单轮最多翻多少页：避免历史遗留大表把一轮任务拖成几分钟 */
const ORPHAN_MAX_PAGES = 10;

export interface OrphanCleanupResult {
  /** 本轮扫描到的候选数 */
  scanned: number;
  /** 确认无引用并移入回收站的数量 */
  trashed: number;
  /** 仍被引用或处理失败而保留的数量 */
  kept: number;
}

/** 孤儿附件保留时长（小时）：读后台设置，默认 24 小时 */
async function resolveOrphanRetentionHours(): Promise<number> {
  const site = await getSiteSetting();
  const hours = Number(site.attachmentOrphanRetentionHours);
  return Number.isFinite(hours) && hours >= 1 ? Math.trunc(hours) : 24;
}

/** 回收站保留时长（小时）：读后台设置，默认 48 小时 */
async function resolveTrashRetentionHours(): Promise<number> {
  const site = await getSiteSetting();
  const hours = Number(site.attachmentTrashRetentionHours);
  return Number.isFinite(hours) && hours >= 1 ? Math.trunc(hours) : 48;
}

/** 扫描孤儿附件：按 id 游标分页，逐个做引用检查，仍被内容引用的一律保留 */
export async function runOrphanCleanup(
  limit = ORPHAN_SCAN_LIMIT,
  maxPages = ORPHAN_MAX_PAGES
): Promise<OrphanCleanupResult> {
  const retentionHours = await resolveOrphanRetentionHours();
  const result: OrphanCleanupResult = { scanned: 0, trashed: 0, kept: 0 };

  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const rows = await findOrphanAttachments(retentionHours, limit, cursor);
    if (rows.length === 0) break;
    result.scanned += rows.length;

    for (const row of rows) {
      try {
        const references = await findAttachmentReferences(row.url);
        if (references.length > 0) {
          result.kept += 1;
          taskDetail(`保留 ${row.url}（仍被 ${references.length} 处内容引用）`);
          continue;
        }
        // 先移入回收站而不是直接删盘，给误判留恢复窗口
        const out = await deleteAttachment(row.id, { force: true });
        if (out.ok) {
          result.trashed += 1;
          taskDetail(`移入回收站 ${row.url}`);
        } else {
          result.kept += 1;
          taskDetail(`处理失败保留 ${row.url}${out.error ? `：${out.error}` : ''}`);
        }
      } catch (err) {
        console.error('[attachment-cleanup] 清理孤儿附件失败:', row.url, err);
        result.kept += 1;
        taskDetail(`异常保留 ${row.url}：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (rows.length < limit) break;
    cursor = rows[rows.length - 1].id;
  }

  console.log(
    `[Scheduler] 孤儿附件清理：扫描 ${result.scanned} 个，移入回收站 ${result.trashed} 个，保留 ${result.kept} 个（保留期 ${retentionHours} 小时）`
  );
  return result;
}

/** 注册附件生命周期的三个系统任务 */
export function startAttachmentScheduler(): void {
  registerTask({
    id: ATTACHMENT_ORPHAN_TASK_ID,
    name: '附件孤儿清理',
    description: '上传后超过保留期仍未被内容引用的附件移入回收站（保留期在「设置 → 附件」配置）',
    intervalSeconds: 6 * 60 * 60,
    source: 'system',
    handler: () => runOrphanCleanup(),
  });

  registerTask({
    id: ATTACHMENT_TRASH_TASK_ID,
    name: '附件回收站清理',
    description: '超过保留期的回收站附件永久删除（仍被引用则自动恢复，保留期在「设置 → 附件」配置）',
    intervalSeconds: 60 * 60,
    source: 'system',
    handler: async () => {
      const retentionHours = await resolveTrashRetentionHours();
      const result = await purgeTrashedAttachments(retentionHours);
      if (result.scanned === 0) taskDetail(`回收站里没有超过保留期（${retentionHours} 小时）的附件`);
      if (result.scanned > 0) {
        console.log(
          `[Scheduler] 回收站清理：扫描 ${result.scanned} 个，永久删除 ${result.purged} 个，自动恢复 ${result.restored} 个，豁免跳过 ${result.skipped} 个，失败 ${result.failed} 个`
        );
      }
      return result;
    },
  });

  registerTask({
    id: ATTACHMENT_RETRY_TASK_ID,
    name: '附件删除重试',
    description: '重试物理删除失败（delete_failed）的附件，按指数退避到点执行',
    intervalSeconds: 10 * 60,
    source: 'system',
    handler: async () => {
      const result = await retryFailedDeletes(DELETE_RETRY_LIMIT);
      if (result.scanned === 0) taskDetail('没有到期待重试的删除失败记录');
      if (result.failed > 0) {
        console.warn(
          `[Scheduler] 附件删除重试：到期 ${result.scanned} 个，成功 ${result.purged} 个，仍失败 ${result.failed} 个`
        );
      }
      return result;
    },
  });

  registerTask({
    id: UPLOAD_CHUNK_TASK_ID,
    name: '分片上传会话清理',
    description: '清理超过 6 小时仍未完成的分片上传临时目录',
    intervalSeconds: 30 * 60,
    source: 'system',
    handler: async () => {
      const removed = await cleanupStaleChunkSessions();
      if (removed === 0) taskDetail('没有超过 6 小时仍未完成的分片会话');
      return { removed };
    },
  });

  registerTask({
    id: ATTACHMENT_PENDING_TASK_ID,
    name: '附件 pending 记录清理',
    description: '上传中途进程退出留下的 pending 记录：文件存在则复活，不存在则删记录',
    intervalSeconds: 15 * 60,
    source: 'system',
    handler: async () => {
      const result = await cleanupPendingAttachments();
      if (result.scanned === 0) taskDetail('没有残留的 pending 上传记录');
      if (result.revived > 0 || result.removed > 0) {
        console.log(
          `[Scheduler] pending 附件清理：扫描 ${result.scanned} 个，复活 ${result.revived} 个，删除 ${result.removed} 个，失败 ${result.failed} 个`
        );
      }
      return result;
    },
  });

  registerTask({
    id: STORAGE_USAGE_TASK_ID,
    name: '存储用量校准',
    description: '每日按附件记录重算已用存储量，纠正计数器偏差',
    intervalSeconds: 24 * 60 * 60,
    // 启动即校准一次：首次部署 / 计数器缺失时不用等到次日
    runOnStart: true,
    source: 'system',
    handler: async () => {
      const result = await recalibrateStorageUsage();
      taskDetail(`按附件记录重算已用存储：${result.usedBytes} 字节`);
      return result;
    },
  });

  // 引用索引：首次启动（或恢复备份后）自动做一次全量重建，完成后置为就绪
  registerTask({
    id: REFERENCE_INDEX_TASK_ID,
    name: '附件引用索引重建',
    description: '索引未就绪时扫描文章 / 页面 / 说说 / 评论重建 URL 索引',
    intervalSeconds: 30 * 60,
    // 启动即检查一次：首次部署或恢复备份后无需等待一个周期
    runOnStart: true,
    source: 'system',
    handler: async () => {
      const { isReferenceIndexReady, rebuildReferenceIndex } = await import('@/lib/upload/url-index');
      if (await isReferenceIndexReady()) {
        taskDetail('索引已就绪，本轮跳过重建');
        return { skipped: true };
      }
      const result = await rebuildReferenceIndex();
      taskDetail(
        `索引未就绪，已重建：文章 ${result.posts} 页面 ${result.pages} 说说 ${result.moments} 评论 ${result.comments}`
      );
      console.log(
        `[Scheduler] 附件引用索引已重建：文章 ${result.posts} 页面 ${result.pages} 说说 ${result.moments} 评论 ${result.comments}`
      );
      return result;
    },
  });

  console.log(
    '[Scheduler] 附件生命周期任务已注册（孤儿 6 小时 / 回收站 1 小时 / 删除重试 10 分钟 / 分片清理 30 分钟 / pending 15 分钟 / 用量校准 24 小时 / 引用索引 30 分钟）'
  );
}
