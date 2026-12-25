// app/api/upload/policies/route.ts — 上传弹窗用的存储库列表（需要 photo:upload）
// 只返回「启用且后端可用」的策略，外加后台设置的两套默认库与场景存储库，供前端预选。
import { NextResponse, type NextRequest } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { checkUnverifiedRestriction } from '@/lib/account-restriction';
import { getMaxUploadSizeMb, getAllowedUploadExts } from '@/lib/upload/policy';
import { listStoragePolicies, scenePolicyId } from '@/lib/upload/storage-policy';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  // 未完成验证账号限制：只读模式放行读取 完全禁止时拒绝（上传接口不走中间件，单独校验）
  const session = await auth();
  if (session?.user?.id) {
    const restriction = await checkUnverifiedRestriction(
      session.user.id,
      await getSiteSetting(),
      true
    );
    if (restriction) return NextResponse.json({ error: restriction }, { status: 403 });
  }

  // 场景：相册 / 友链 / 说说 / 文章，用于预选「设置 → 附件 → 存储库」里为该场景指定的库
  const scene = new URL(req.url).searchParams.get('scene');

  const [policies, site, maxMb, allowedExts] = await Promise.all([
    listStoragePolicies(),
    getSiteSetting(),
    getMaxUploadSizeMb().catch(() => 0),
    getAllowedUploadExts().catch(() => []),
  ]);
  const list = policies
    .filter((policy) => policy.enabled && policy.available)
    .map((policy) => ({
      id: policy.id,
      name: policy.name,
      displayName: policy.displayName,
      provider: policy.provider,
      maxSize: policy.maxSize,
      isDefault: policy.isDefault,
    }));

  return NextResponse.json({
    list,
    // 全局单文件上限（MB）：前端选文件时先校验，避免传完才被服务端拒绝
    maxMb,
    // 允许的扩展名：内置 + 后台自定义，前端选文件时先拦掉不支持的类型
    allowedExts,
    defaults: {
      // 该场景在设置里指定的存储库（未配置为 null，弹窗按列表首项=优先级最高预选）
      scene: scenePolicyId(site, scene),
    },
  });
}
