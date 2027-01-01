// app/api/console/system/version/route.ts — 版本管理器：读取版本快照 / 重新加密封印
// 分发版本只持有验签公钥，无法签发升级包
import { NextResponse } from 'next/server';
import { requirePermission, hasPermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getVersionSnapshot, sealCurrentVersion } from '@/lib/version';

export const runtime = 'nodejs';

export async function GET() {
  const check = await requirePermission('settings:view');
  if (check) return check;

  const session = await auth();
  const canManage = hasPermission(session, 'settings:update');
  const snapshot = await getVersionSnapshot();

  return NextResponse.json({
    version: snapshot.version,
    buildId: snapshot.buildId,
    seal: snapshot.seal,
    sealValid: snapshot.sealValid,
    canManage,
    publicKeyFingerprint: snapshot.publicKeyFingerprint,
  });
}

export async function POST() {
  const check = await requirePermission('settings:update');
  if (check) return check;

  try {
    const sealed = await sealCurrentVersion();
    return NextResponse.json({ ok: true, ...sealed });
  } catch (err) {
    console.error('[Version] 封印失败:', err);
    return NextResponse.json({ error: '封印失败' }, { status: 500 });
  }
}
