// app/api/console/storage-policies/test/route.ts — 测试存储后端连接
// 真实上传一张 1x1 PNG 再删除，验证凭据 / Endpoint / 读写权限是否可用。
// 写操作：settings:update（服务端校验，不能只靠前端隐藏按钮）。
// 支持两种场景：新建向导里用表单值直接测（不落库）；编辑时带 id，密钥留空沿用已保存值。
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/lib/api-auth';
import { resolveTestProviderConfig } from '@/lib/upload/storage-policy';
import { probeStorageProvider } from '@/lib/upload/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const testSchema = z.object({
  /** 编辑已有策略时传，密钥字段留空会沿用已保存的值 */
  id: z.string().optional(),
  provider: z.string().min(1).max(100),
  config: z.record(z.string(), z.string().max(2000)).optional(),
});

export async function POST(req: NextRequest) {
  const check = await requirePermission('settings:update');
  if (check) return check;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  }
  const parsed = testSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || '参数校验失败' }, { status: 400 });
  }

  try {
    const { provider, config } = await resolveTestProviderConfig(
      parsed.data.provider,
      parsed.data.config ?? {},
      parsed.data.id
    );
    // 本地与云端都能真实探测：本地会写一张 1x1 PNG 再删掉，验证目录可写
    const result = await probeStorageProvider(provider, config);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '测试连接失败' },
      { status: 400 }
    );
  }
}
