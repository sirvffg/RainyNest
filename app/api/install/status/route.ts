// app/api/install/status/route.ts — 安装向导状态与环境自检（匿名可访问，只有在未安装时返回明细）
import { NextResponse, NextRequest } from 'next/server';
import { getInstallState } from '@/lib/install/state';
import { runEnvironmentChecks } from '@/lib/install/checks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const state = await getInstallState();
  // 已安装后不再暴露环境细节，避免顺手把服务器信息摊给外部
  if (state.installed) return NextResponse.json({ installed: true });

  const checks = await runEnvironmentChecks();

  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || 'localhost:3000';
  const proto = req.headers.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');

  return NextResponse.json({
    installed: false,
    checks,
    defaults: {
      siteTitle: 'RainyNest',
      siteDescription: '一个关于技术与生活的博客',
      siteUrl: `${proto}://${host}`,
    },
  });
}
