// instrumentation.ts — Next.js 启动钩子
// 只在 Node Runtime 执行启动任务：插件系统与后台定时任务。
// 注意：必须把 Node-only 的 import 包在 `NEXT_RUNTIME === 'nodejs'` 的 if 块内，
// 这样 Turbopack 给 Edge 编译 instrumentation 时才能把整块静态消除；
// 用「提前 return」的写法不会做控制流 DCE，会把 adm-zip 等 Node 依赖打进 Edge 包。
//
// 后台任务归属由 RN_SCHEDULER_MODE 控制：
//   inline（默认）= 当前进程执行；external = 交给独立 worker 进程；off = 都不执行
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // 构建阶段不启动任何常驻任务
    if (process.env.NEXT_PHASE === 'phase-production-build') return;

    // Web 进程始终需要插件：HTTP 路由、扩展点、配置都依赖插件注册表
    try {
      const { bootPlugins } = await import('./lib/plugin/engine');
      await bootPlugins();
    } catch (err) {
      console.error('[Instrumentation] bootPlugins failed:', err);
    }

    // 预建上传目录（other / gallery / friend_link / shuoshuo / posts / comments）
    try {
      const { ensureUploadSceneDirs } = await import('./lib/upload/providers/local');
      await ensureUploadSceneDirs();
    } catch (err) {
      console.error('[Instrumentation] ensureUploadSceneDirs failed:', err);
    }

    try {
      const { checkRuntimeEnv, startBackgroundJobs } = await import('./lib/background');
      await checkRuntimeEnv();
      const mode = (process.env.RN_SCHEDULER_MODE || 'inline').trim().toLowerCase();
      if (mode === 'inline') {
        await startBackgroundJobs();
      } else {
        console.log(
          `[Scheduler] RN_SCHEDULER_MODE=${mode}，Web 进程不启动后台任务${
            mode === 'external' ? '（请确保已运行 npm run worker）' : ''
          }`
        );
      }
    } catch (err) {
      console.error('[Instrumentation] startBackgroundJobs failed:', err);
    }
  }
}
