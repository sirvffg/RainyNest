// app/api/console/system/upgrade/restart/route.ts — 升级后重启进程
// 只写重启标记并退出，由 boot.sh 的守护循环自动拉起，无需 PM2
import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { requirePermission } from '@/lib/api-auth';

export const runtime = 'nodejs';

export async function POST() {
  const check = await requirePermission('settings:update');
  if (check) return check;

  try {
    fs.writeFileSync(path.join(process.cwd(), 'data', '.restart-requested'), new Date().toISOString());
  } catch (err) {
    console.error('[Upgrade] 写入重启标记失败:', err);
    return NextResponse.json({ error: '写入重启标记失败' }, { status: 500 });
  }

  // 先把响应发出去，再退出进程，让 boot.sh 检测标记后重新启动
  setTimeout(() => process.exit(0), 1500);
  return NextResponse.json({ ok: true, message: '进程即将重启' });
}
