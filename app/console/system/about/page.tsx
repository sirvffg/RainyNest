// app/console/system/about/page.tsx — RainyNest 系统信息
// 只读页面：版本、运行环境、数据存储与内容统计，不提供任何写操作
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Activity,
  Clock,
  Cpu,
  Database,
  FileText,
  HardDrive,
  MessageSquare,
  Paperclip,
  Server,
  Users,
} from 'lucide-react';
import { db } from '@/lib/prisma';
import { dbDir } from '@/lib/paths';
import VersionManager from '@/components/admin/VersionManager';

function readJson(p: string): { version?: string } {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
}

function fileSize(p: string): number {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line/60 py-2 last:border-0">
      <span className="shrink-0 text-[13px] text-fg-muted">{label}</span>
      <span className="truncate text-right text-[13px] font-medium" title={value}>
        {value}
      </span>
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: typeof Server;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-line bg-bg p-5 shadow-sm transition-all duration-300 hover:border-primary/30 hover:shadow-md">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="h-4 w-4" />
        </span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

export default async function AboutPage() {
  const root = process.cwd();
  const pkg = readJson(path.join(root, 'package.json'));
  const nextPkg = readJson(path.join(root, 'node_modules/next/package.json'));
  const reactPkg = readJson(path.join(root, 'node_modules/react/package.json'));
  const buildId = (() => {
    try {
      return fs.readFileSync(path.join(root, '.next/BUILD_ID'), 'utf8').trim();
    } catch {
      return '未知';
    }
  })();

  const startedAt = new Date(Date.now() - process.uptime() * 1000);
  const rss = formatBytes(process.memoryUsage().rss);
  const totalMem = os.totalmem();
  const usedMem = totalMem - os.freemem();
  const dataDir = dbDir();
  const blogDb = fileSize(path.join(dataDir, 'blog.db'));
  const analyticsDb = fileSize(path.join(dataDir, 'analytics.db'));

  const [posts, comments, users, attachments] = await Promise.all([
    db.post.count().catch(() => 0),
    db.comment.count().catch(() => 0),
    db.user.count().catch(() => 0),
    db.attachment.count().catch(() => 0),
  ]);

  return (
    <div className="space-y-7 pb-8">
      <header>
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-primary">
          <Activity className="h-3.5 w-3.5" /> 系统
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">RainyNest</h1>
        <p className="mt-1 text-sm text-fg-muted">当前运行环境与数据存储概览</p>
      </header>

      <VersionManager />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="版本信息" icon={Server}>
          <Row label="RainyNest" value={pkg.version ? `v${pkg.version}` : '未知'} />
          <Row label="Next.js" value={nextPkg.version ? `v${nextPkg.version}` : '未知'} />
          <Row label="React" value={reactPkg.version ? `v${reactPkg.version}` : '未知'} />
          <Row label="构建 ID" value={buildId.slice(0, 12)} />
          <Row label="Node.js" value={process.version} />
          <Row label="运行模式" value={process.env.NODE_ENV ?? 'production'} />
        </Card>

        <Card title="运行状态" icon={Cpu}>
          <Row label="已运行" value={formatUptime(process.uptime())} />
          <Row label="启动时间" value={startedAt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} />
          <Row label="进程内存" value={rss} />
          <Row label="系统内存" value={`${formatBytes(usedMem)} / ${formatBytes(totalMem)}`} />
          <Row label="CPU 核心" value={`${os.cpus().length} 核`} />
          <Row label="平台" value={`${process.platform} ${process.arch}`} />
        </Card>

        <Card title="数据存储" icon={Database}>
          <Row label="数据目录" value={dataDir} />
          <Row label="主库 blog.db" value={formatBytes(blogDb)} />
          <Row label="统计库 analytics.db" value={formatBytes(analyticsDb)} />
          <Row label="数据库合计" value={formatBytes(blogDb + analyticsDb)} />
          <div className="mt-3 flex items-center gap-1.5 text-[12px] text-fg-muted">
            <HardDrive className="h-3.5 w-3.5" />
            SQLite · WAL 模式 · 每 30 分钟合并一次
          </div>
        </Card>

        <Card title="内容统计" icon={FileText}>
          <Row label="文章" value={posts.toLocaleString('zh-CN')} />
          <Row label="评论" value={comments.toLocaleString('zh-CN')} />
          <Row label="用户" value={users.toLocaleString('zh-CN')} />
          <Row label="附件" value={attachments.toLocaleString('zh-CN')} />
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-bg px-5 py-4 text-[13px] text-fg-muted shadow-sm">
        <span className="flex items-center gap-1.5">
          <Clock className="h-4 w-4" /> 时区 Asia/Shanghai
        </span>
        <span className="flex items-center gap-1.5">
          <MessageSquare className="h-4 w-4" /> 评论与互动数据随主库写入
        </span>
        <span className="flex items-center gap-1.5">
          <Users className="h-4 w-4" /> 多用户与角色权限内置
        </span>
        <span className="flex items-center gap-1.5">
          <Paperclip className="h-4 w-4" /> 附件统一走 /api/upload
        </span>
      </div>
    </div>
  );
}
