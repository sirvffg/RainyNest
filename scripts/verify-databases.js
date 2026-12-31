// scripts/verify-databases.js — 启动前校验主库与统计库的关键表，缺表直接以非零退出
// boot.sh 用它兜住「迁移被跳过但进程照常启动」的情况
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { dbDir } = require('./lib/data-root.cjs');

const REQUIRED = [
  {
    file: 'blog.db',
    tables: ['User', 'SiteSetting', 'Post', 'Page', 'Menu', 'Role', 'Permission', '_prisma_migrations'],
  },
  {
    file: 'analytics.db',
    tables: ['PageView', 'OnlineVisitor', 'LoginLog', 'DailyStat', 'PathStat'],
  },
];

let failed = false;

for (const target of REQUIRED) {
  const file = path.join(dbDir(), target.file);
  if (!fs.existsSync(file)) {
    console.error(`[verify] ✗ 缺少数据库文件：${target.file}`);
    failed = true;
    continue;
  }

  const db = new Database(file, { readonly: true });
  try {
    const names = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name)
    );
    const missing = target.tables.filter((name) => !names.has(name));
    if (missing.length > 0) {
      console.error(`[verify] ✗ ${target.file} 缺少表：${missing.join(', ')}`);
      failed = true;
    } else {
      console.log(`[verify] ✓ ${target.file} 结构完整（关键表 ${target.tables.length} 张）`);
    }
  } finally {
    db.close();
  }
}

process.exit(failed ? 1 : 0);
