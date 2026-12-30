// app/api/console/system/scheduler/log/route.ts — 读取单个定时任务的当天运行日志
// 只读接口：需要 scheduler:manage 权限，
// 只读取 data/logs/scheduler 下的文件，不接受任意路径。
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { readTaskLog } from '@/lib/scheduler/log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const check = await requirePermission('scheduler:manage');
  if (check) return check;

  const url = new URL(req.url);
  const taskId = (url.searchParams.get('taskId') || '').trim();
  if (!taskId) {
    return NextResponse.json({ error: '缺少 taskId' }, { status: 400 });
  }
  const date = (url.searchParams.get('date') || '').trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'date 格式应为 YYYY-MM-DD' }, { status: 400 });
  }

  const snapshot = await readTaskLog(taskId, date ? new Date(`${date}T00:00:00`) : new Date());
  return NextResponse.json(snapshot);
}
