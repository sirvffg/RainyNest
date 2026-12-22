// lib/background/index.ts — 后台任务入口（Web 进程内联 或 独立 worker 进程共用）
// 通过 RN_SCHEDULER_MODE 决定由谁执行：
//   inline（默认）：Web 进程自己跑全部定时任务，单进程部署
//   external     ：Web 进程不跑，交给 `npm run worker` 启动的独立进程
//   off          ：任何进程都不自动跑，完全手动触发
import 'server-only';

/** 运行时环境检查（只在启动时打印一次） */
export async function checkRuntimeEnv(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && !(process.env.UPLOAD_SIGN_SECRET || '').trim()) {
    console.warn(
      '[Runtime] 未设置 UPLOAD_SIGN_SECRET，私有附件签名密钥将自动生成并存入数据库；多实例部署请务必固定该环境变量'
    );
  }
}

/** 启动全部后台任务；同一进程内只会注册一次（调度器内部有全局标记） */
export async function startBackgroundJobs(): Promise<void> {
  try {
    const { startAnalyticsScheduler } = await import('@/lib/analytics/scheduler');
    startAnalyticsScheduler();
  } catch (err) {
    console.error('[Background] startAnalyticsScheduler failed:', err);
  }

  try {
    const { startBackupScheduler } = await import('@/lib/backup/scheduler');
    startBackupScheduler();
  } catch (err) {
    console.error('[Background] startBackupScheduler failed:', err);
  }

  // 定时发布：注册到系统级调度器（20 秒节拍检查一次到点的 SCHEDULED 文章）
  try {
    const { startScheduler, registerTask } = await import('@/lib/scheduler');
    startScheduler();
    const { publishScheduledPosts } = await import('@/lib/cron/publish-scheduled');
    registerTask({
      id: 'system:publish-scheduled',
      name: '定时发布文章',
      description: '检查到点的 SCHEDULED 文章并转为 PUBLISHED',
      intervalSeconds: 20,
      source: 'system',
      handler: publishScheduledPosts,
    });
    console.log('[Scheduler] 定时发布任务已注册（每 20 秒检查）');
  } catch (err) {
    console.error('[Background] register publish task failed:', err);
  }

  // 友链检测：注册到系统级调度器（每 30 分钟挑到期链接检测）
  try {
    const { startLinkScheduler } = await import('@/lib/link/scheduler');
    startLinkScheduler();
  } catch (err) {
    console.error('[Background] register link verify task failed:', err);
  }

  // 附件生命周期：孤儿清理 / 回收站清理 / 删除失败重试 / pending 清理 / 用量校准 / 引用索引
  try {
    const { startAttachmentScheduler } = await import('@/lib/upload/scheduler');
    startAttachmentScheduler();
  } catch (err) {
    console.error('[Background] startAttachmentScheduler failed:', err);
  }

  // 用户名历史清理：按站点设置的保留天数删除超期旧用户名
  try {
    const { registerTask } = await import('@/lib/scheduler');
    const { pruneUsernameHistory } = await import('@/lib/username');
    registerTask({
      id: 'system:username-history',
      name: '清理用户名历史',
      description: '按站点设置的保留天数清理超期的旧用户名记录',
      intervalSeconds: 6 * 60 * 60,
      source: 'system',
      handler: async () => {
        const result = await pruneUsernameHistory();
        if (result.removed > 0) {
          console.log(`[Scheduler] 已清理 ${result.removed} 条超期用户名历史（保留 ${result.keepDays} 天）`);
        }
      },
    });
    console.log('[Scheduler] 用户名历史清理任务已注册（每 6 小时检查）');
  } catch (err) {
    console.error('[Background] register username history task failed:', err);
  }
}
