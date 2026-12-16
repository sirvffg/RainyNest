// app/api/cron/username-history/route.ts — 用户名历史清理触发端点
// 自托管：系统调度器内部调用；外部：curl 带 CRON_SECRET 调用
import { headers } from 'next/headers';
import { pruneUsernameHistory } from '@/lib/username';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const authHeader = (await headers()).get('authorization');
  // 未配置 CRON_SECRET 时不做校验（本地/自托管便捷调用）
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { removed, keepDays } = await pruneUsernameHistory();
    return Response.json({ success: true, removed, keepDays });
  } catch (err) {
    return Response.json(
      { success: false, error: err instanceof Error ? err.message : '用户名历史清理失败' },
      { status: 500 }
    );
  }
}
