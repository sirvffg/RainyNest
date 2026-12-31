// lib/install/checks.ts — 安装第一步的环境自检
// 只做只读探测：Node 版本、数据目录可写、数据库是否已迁移、统计库是否就绪
import fs from 'node:fs';
import path from 'node:path';
import { dataRoot, dbDir } from '@/lib/paths';
import { db } from '@/lib/prisma';

export interface CheckItem {
  key: string;
  label: string;
  ok: boolean;
  /** 不通过时给用户看的说明 / 命令 */
  detail: string;
  /** 致命项不通过时不允许继续安装 */
  fatal: boolean;
}

export async function runEnvironmentChecks(): Promise<CheckItem[]> {
  const items: CheckItem[] = [];

  // 1. Node 版本：Next 15 与 better-sqlite3 12 要求 20 及以上
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  items.push({
    key: 'node',
    label: 'Node.js 版本',
    ok: nodeMajor >= 20,
    detail: nodeMajor >= 20 ? `当前 v${process.versions.node}` : `当前 v${process.versions.node}，需要 20 及以上`,
    fatal: true,
  });

  // 2. 数据目录可写：数据库、附件、缓存都写在这里
  let dataOk = false;
  let dataDetail = dataRoot();
  try {
    fs.mkdirSync(dataRoot(), { recursive: true });
    fs.accessSync(dataRoot(), fs.constants.W_OK);
    dataOk = true;
  } catch (err) {
    dataDetail = `${dataRoot()} 不可写：${err instanceof Error ? err.message : String(err)}`;
  }
  items.push({ key: 'data', label: '数据目录可写', ok: dataOk, detail: dataDetail, fatal: true });

  // 3. 数据库已迁移：SiteSetting 表能查通说明 prisma migrate deploy 跑过
  let migrated = false;
  let migratedDetail = '数据库连接失败';
  try {
    await db.$queryRaw`SELECT 1 FROM "SiteSetting" LIMIT 1`;
    migrated = true;
    migratedDetail = '已执行 prisma migrate deploy';
  } catch {
    migratedDetail = '未执行 npx prisma migrate deploy';
  }
  items.push({ key: 'migrated', label: '数据库已初始化', ok: migrated, detail: migratedDetail, fatal: true });

  // 4. 统计库：boot 脚本里的 init-analytics-db.js 负责创建
  const analyticsFile = path.join(dbDir(), 'analytics.db');
  items.push({
    key: 'analytics',
    label: '统计库已就绪',
    ok: fs.existsSync(analyticsFile),
    detail: fs.existsSync(analyticsFile) ? analyticsFile : '缺少 data/db/analytics.db，稍后执行 node scripts/init-analytics-db.js',
    fatal: false,
  });

  // 5. 空库提示：已有内容时说明装的是老站点，安装会被拒绝
  let userCount = 0;
  try {
    userCount = await db.user.count();
  } catch {
    userCount = 0;
  }
  items.push({
    key: 'empty',
    label: '数据库内容',
    ok: userCount === 0,
    detail: userCount === 0 ? '空库，可继续安装' : `已有 ${userCount} 个用户，安装向导会拒绝执行`,
    fatal: false,
  });

  return items;
}
