// app/api/upload/policies/route.ts — 上传弹窗用的存储库列表（需要 photo:upload）
// 只返回「启用且后端可用」的策略，外加后台设置的两套默认库，供前端预选。
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { getSiteSetting } from '@/lib/site';
import { getMaxUploadSizeMb, ALLOWED_UPLOAD_EXTS } from '@/lib/upload/policy';
import { listStoragePolicies } from '@/lib/upload/storage-policy';

export const runtime = 'nodejs';

export async function GET() {
  const check = await requirePermission('photo:upload');
  if (check) return check;

  const [policies, site, maxMb] = await Promise.all([
    listStoragePolicies(),
    getSiteSetting(),
    getMaxUploadSizeMb().catch(() => 0),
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
    // 允许的扩展名：前端选文件时就拦掉不支持的类型
    allowedExts: ALLOWED_UPLOAD_EXTS,
    defaults: {
      console: site.storagePolicyConsole ?? null,
      uc: site.storagePolicyUser ?? null,
    },
  });
}
