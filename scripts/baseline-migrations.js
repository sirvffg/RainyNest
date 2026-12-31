// scripts/baseline-migrations.js — 空库初始化后，把历史迁移标记为已应用
// 背景：prisma/migrations 里的迁移是照着既有数据库增量补写的，部分迁移假设某些列/表已经存在
// （例如 Attachment.scene 从未在任何迁移里创建），从零逐条执行必然失败。
// 因此空库先用 `prisma db push` 按 schema.prisma 建全结构，再由本脚本补齐 _prisma_migrations 记录，
// 之后每次启动的 `prisma migrate deploy` 只需要执行真正新增的迁移。
// 已有数据的库不受影响：本脚本只标记尚未记录成功的迁移，且只在业务表存在时运行。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { projectRoot, dbDir } = require('./lib/data-root.cjs');

const MIGRATIONS_DIR = path.join(projectRoot, 'prisma', 'migrations');

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "checksum" TEXT NOT NULL,
  "finished_at" DATETIME,
  "migration_name" TEXT NOT NULL,
  "logs" TEXT,
  "rolled_back_at" DATETIME,
  "started_at" DATETIME NOT NULL DEFAULT current_timestamp,
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);`;

function main() {
  const dbFile = path.join(dbDir(), 'blog.db');
  if (!fs.existsSync(dbFile)) {
    console.log('[baseline] 未找到 blog.db，跳过（需要先执行 prisma db push）');
    return;
  }

  const db = new Database(dbFile);
  try {
    const hasUserTable = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'User'")
      .get();
    if (!hasUserTable) {
      console.log('[baseline] 业务表尚未创建，跳过');
      return;
    }

    db.exec(CREATE_TABLE_SQL);

    const applied = new Set(
      db
        .prepare('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL')
        .all()
        .map((row) => row.migration_name)
    );

    const names = fs
      .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    const now = new Date().toISOString();
    const insert = db.prepare(
      `INSERT INTO "_prisma_migrations"
        ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
       VALUES (?, ?, ?, ?, NULL, NULL, ?, 1)`
    );

    let inserted = 0;
    const run = db.transaction(() => {
      for (const name of names) {
        if (applied.has(name)) continue;
        insert.run(crypto.randomUUID(), `manual-${Date.now()}`, now, name, now);
        inserted += 1;
      }
    });
    run();

    console.log(`[baseline] ✓ 已标记 ${inserted} 条历史迁移为已应用（共 ${names.length} 条）`);
  } finally {
    db.close();
  }
}

main();
