// app/api/health/route.ts — 健康检查（容器编排 / 进程守护共用）
// 匿名可访问：只返回数据库连通性与上传目录可写状态，不包含任何业务数据，
// 因此无需鉴权；用于 Docker HEALTHCHECK 与 PM2/systemd 探活。
import { NextResponse } from 'next/server';
import { access, constants } from 'node:fs/promises';
import { db } from '@/lib/prisma';
import { uploadsRoot } from '@/lib/upload/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const checks = { database: false, uploads: false };
  try {
    await db.$queryRaw`SELECT 1`;
    checks.database = true;
  } catch {
    /* 数据库不可用时保持 false */
  }
  try {
    await access(uploadsRoot(), constants.W_OK);
    checks.uploads = true;
  } catch {
    /* 目录不存在或不可写时保持 false */
  }
  const ok = checks.database && checks.uploads;
  return NextResponse.json({ ok, checks }, { status: ok ? 200 : 503 });
}
