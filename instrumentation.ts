// instrumentation.ts — Next.js 启动钩子
// 只在 Node Runtime 执行启动任务：插件系统、访问统计、定时备份、定时发布。
// 注意：必须把 Node-only 的 import 包在 `NEXT_RUNTIME === 'nodejs'` 的 if 块内，
// 这样 Turbopack 给 Edge 编译 instrumentation 时才能把整块静态消除；
// 用「提前 return」的写法不会做控制流 DCE，会把 adm-zip 等 Node 依赖打进 Edge 包。
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // 构建阶段不启动任何常驻任务
    if (process.env.NEXT_PHASE === 'phase-production-build') return;

    try {
      const { bootPlugins } = await import('./lib/plugin/engine');
      await bootPlugins();
    } catch (err) {
      console.error('[Instrumentation] bootPlugins failed:', err);
    }

    try {
      const { startAnalyticsScheduler } = await import('./lib/analytics/scheduler');
      startAnalyticsScheduler();
    } catch (err) {
      console.error('[Instrumentation] startAnalyticsScheduler failed:', err);
    }

    try {
      const { startBackupScheduler } = await import('./lib/backup/scheduler');
      startBackupScheduler();
    } catch (err) {
      console.error('[Instrumentation] startBackupScheduler failed:', err);
    }

    // 定时发布：注册到系统级调度器（20 秒节拍检查一次到点的 SCHEDULED 文章）
    try {
      const { startScheduler, registerTask } = await import('./lib/scheduler');
      startScheduler();
      const { publishScheduledPosts } = await import('./lib/cron/publish-scheduled');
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
      console.error('[Instrumentation] register publish task failed:', err);
    }

    // 友链检测：注册到系统级调度器（每 30 分钟挑到期链接检测）
    try {
      const { startLinkScheduler } = await import('./lib/link/scheduler');
      startLinkScheduler();
    } catch (err) {
      console.error('[Instrumentation] register link verify task failed:', err);
    }

    // 附件生命周期：孤儿清理 / 回收站清理 / 删除失败重试
    try {
      const { startAttachmentScheduler } = await import('./lib/upload/scheduler');
      startAttachmentScheduler();
    } catch (err) {
      console.error('[Instrumentation] startAttachmentScheduler failed:', err);
    }

    // 用户名历史清理：按站点设置的保留天数删除超期旧用户名
    try {
      const { registerTask } = await import('./lib/scheduler');
      const { pruneUsernameHistory } = await import('./lib/username');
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
      console.error('[Instrumentation] register username history task failed:', err);
    }
  }
}
