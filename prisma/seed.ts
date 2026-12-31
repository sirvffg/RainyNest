// prisma/seed.ts — 命令行种子数据（权限 + 角色 + 管理员 + 默认主题 + 示例内容）
// 运行：npm run db:seed
// 站点通过安装向导部署时走 lib/install/service.ts，这里是给命令行 / 容器场景准备的等价入口，
// 执行完会写入安装标记，避免已 seed 的站点再弹安装向导。
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seedBaseData } from '../lib/install/seed';
import { writeInstallMarker } from '../lib/install/state';

const db = new PrismaClient();

async function main() {
  console.log('[Seed] 开始写入种子数据...');

  const passwordHash = await bcrypt.hash('admin123', 10);

  const result = await db.$transaction(
    (tx) =>
      seedBaseData(tx, {
        admin: {
          username: 'admin',
          displayName: '管理员',
          email: 'admin@rainynest.com',
          passwordHash,
          bio: 'RainyNest 创始人',
          siteOwner: true,
        },
        withDemo: true,
      }),
    { timeout: 60000 }
  );

  writeInstallMarker({ admin: 'admin', source: 'cli-seed' });

  console.log(`[Seed] ✓ ${result.permissionCount} 个权限 / ${result.roleCount} 个内置角色`);
  console.log('[Seed] ✓ 管理员账号 admin / admin123（已标记站长）');
  console.log('[Seed] 全部完成');
}

main()
  .catch((e) => {
    console.error('[Seed] ✗ 失败:', e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
