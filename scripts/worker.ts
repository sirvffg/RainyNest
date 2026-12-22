// scripts/worker.ts — 独立后台任务进程（与 Web 进程分离）
// 启动：npm run worker
// 需要 Web 进程侧设置 RN_SCHEDULER_MODE=external，否则两边都会执行定时任务。
// 依赖：tsx（devDependency）。生产环境请用 npm ci 完整安装，不要 --omit=dev。
import { loadEnvConfig } from '@next/env';

// 与 Next 使用同一套 .env 加载规则
loadEnvConfig(process.cwd());

const KEEP_ALIVE = setInterval(() => {}, 1 << 30);

function shutdown(signal: string): void {
  clearInterval(KEEP_ALIVE);
  console.log(`[Worker] 收到 ${signal}，后台任务进程退出`);
  process.exit(0);
}

async function main(): Promise<void> {
  const mode = (process.env.RN_SCHEDULER_MODE || 'inline').trim().toLowerCase();
  if (mode === 'off') {
    console.log('[Worker] RN_SCHEDULER_MODE=off，无需启动 worker 进程');
    process.exit(0);
  }
  if (mode === 'inline') {
    console.warn('[Worker] RN_SCHEDULER_MODE=inline：Web 进程也会执行定时任务，双进程会重复执行，建议设为 external');
  }

  // 插件必须在本进程启动：插件的定时任务通过 ctx.scheduler 注册在「当前进程」
  const { bootPlugins } = await import('../lib/plugin/engine');
  await bootPlugins();

  const { checkRuntimeEnv, startBackgroundJobs } = await import('../lib/background');
  await checkRuntimeEnv();
  await startBackgroundJobs();
  console.log('[Worker] 后台任务进程已启动（独立于 Web，不接收 HTTP 请求）');
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main().catch((err) => {
  console.error('[Worker] 启动失败:', err);
  process.exit(1);
});
