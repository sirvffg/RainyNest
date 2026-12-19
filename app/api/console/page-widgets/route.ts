// app/api/console/page-widgets/route.ts — 页面编辑器文档：已注册组件 + 站内 GET 接口清单（实时读取）
import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/api-auth';
import { ensurePageWidgetsReady, listPageWidgetDocs } from '@/lib/widgets/page-widgets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 不对外展示的内部路由段：后台接口 / 登录 / 定时任务 / 插件内部
const SKIP = new Set(['console', 'auth', 'cron', 'plugin']);

interface ApiRouteInfo {
  path: string;
  note: string;
  /** none 匿名可读 | partial 部分查询参数需登录 | all 必须登录 */
  auth: 'none' | 'partial' | 'all';
}

function collectRouteFiles(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRouteFiles(full, out);
    else if (entry.name === 'route.ts' || entry.name === 'route.js') out.push(full);
  }
  return out;
}

function describeRoute(file: string): ApiRouteInfo | null {
  let src = '';
  try {
    src = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  // 只列提供 GET 的路由（页面里可直接 fetch 的读接口）
  const getMatch = /export\s+(?:async\s+)?(?:function|const)\s+GET\b/.exec(src);
  if (!getMatch) return null;

  const rel = path.relative(path.join(process.cwd(), 'app'), file).replace(/\\/g, '/');
  const segs = rel.replace(/\/route\.(ts|js)$/, '').split('/');
  if (segs.slice(1).some((s) => SKIP.has(s))) return null;

  const url = `/${segs
    .map((s) => (s.startsWith('[') ? `:${s.replace(/[^\w]/g, '')}` : s))
    .join('/')}`;

  // 文件首行注释作为说明，如「// app/api/posts/route.ts — 文章列表 / 创建」
  const first = src.split('\n').find((line) => line.trim()) ?? '';
  const note = first.startsWith('//') ? first.replace(/^\/\/\s*/, '').split('—').pop()!.trim() : '';

  // 只看 GET 函数体里会让匿名请求失败的校验（requirePermission / 未登录直接 401）
  const after = src.slice(getMatch.index + 1);
  const nextExport = after.search(/\nexport\s/);
  const scope = nextExport === -1 ? after : after.slice(0, nextExport + 1);
  const authMatch = /requirePermission\(|!\s*session/.exec(scope);
  let auth: ApiRouteInfo['auth'] = 'none';
  if (authMatch) {
    // 校验前已经有 return 分支 → 带特定参数时会走公开逻辑（如带 postId 读评论）
    const firstReturn = scope.search(/\breturn\b/);
    auth = firstReturn !== -1 && firstReturn < authMatch.index ? 'partial' : 'all';
  }

  return { path: url, note, auth };
}

export async function GET() {
  const check = await requirePermission('console:access');
  if (check) return check;

  // 插件小组件在 boot 时注册，这里先确保已加载
  await ensurePageWidgetsReady();

  const apis = collectRouteFiles(path.join(process.cwd(), 'app', 'api'))
    .map(describeRoute)
    .filter((v): v is ApiRouteInfo => v !== null)
    .sort((a, b) => a.path.localeCompare(b.path));

  return NextResponse.json({ widgets: listPageWidgetDocs(), apis });
}
