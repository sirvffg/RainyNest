'use client';

// app/console/system/users/audit/page.tsx — 用户审计（后台对用户账号的操作记录）
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, ScrollText, Search, X } from 'lucide-react';

interface AuditItem {
  id: string;
  actorId: string | null;
  actorName: string | null;
  targetId: string | null;
  targetName: string | null;
  action: string;
  detail: string | null;
  ip: string | null;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  create: '新建用户',
  update: '编辑资料',
  delete: '删除用户',
  enable: '启用账号',
  disable: '禁用账号',
  'reset-password': '重置密码',
  'assign-role': '调整角色',
  'site-owner': '站长变更',
  'revoke-session': '下线设备',
  batch: '批量操作',
};

/** 动作徽章配色：删除 / 禁用走红 启用 / 新建走绿 其余蓝色 */
function actionStyle(action: string): string {
  if (action === 'delete' || action === 'disable') return 'bg-red-50 text-red-500';
  if (action === 'create' || action === 'enable') return 'bg-emerald-50 text-emerald-600';
  if (action === 'reset-password' || action === 'site-owner') return 'bg-amber-50 text-amber-600';
  return 'bg-primary/10 text-primary';
}

function fmtTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { hour12: false });
}

const inputClass =
  'w-full rounded border border-line bg-bg py-2 pl-9 pr-9 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function UserAuditPage() {
  const [list, setList] = useState<AuditItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState('');
  const [action, setAction] = useState('');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');

  // 关键词防抖：输入停顿后再请求
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(keyword.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        order,
        ...(action ? { action } : {}),
        ...(query ? { keyword: query } : {}),
      });
      const res = await fetch(`/api/console/users/audit?${params.toString()}`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '加载审计记录失败');
      setList(Array.isArray(data?.list) ? data.list : []);
      setTotal(Number(data?.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载审计记录失败');
      setList([]);
      setTotal(0);
    }
    setLoading(false);
  }, [page, pageSize, order, action, query]);

  useEffect(() => {
    load();
  }, [load]);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <div className="anim-fade-in-up overflow-hidden rounded-lg border border-line bg-bg">
        {/* 标题区 */}
        <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ScrollText className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-medium">用户审计</h1>
              <p className="truncate text-xs text-fg-muted">
                记录后台对用户账号的新建 编辑 禁用 删除 角色与设备操作
              </p>
            </div>
          </div>
          <Link
            href="/console/system/users"
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 sm:ml-auto"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回用户列表
          </Link>
        </div>

        {/* 筛选区 */}
        <div className="flex flex-col gap-2.5 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:px-5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <input
              type="search"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索操作人 目标账号 详情"
              className={inputClass}
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-90"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <select
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
              aria-label="筛选操作类型"
              className="rounded border border-line bg-bg px-2.5 py-2 text-xs text-fg outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              <option value="">全部操作</option>
              {Object.entries(ACTION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <span className="text-xs text-fg-muted">时间</span>
              <div className="flex items-center rounded-full border border-line p-0.5">
                {(
                  [
                    ['desc', '最新在前'],
                    ['asc', '最早在前'],
                  ] as const
                ).map(([dir, label]) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => {
                      setOrder(dir);
                      setPage(1);
                    }}
                    aria-pressed={order === dir}
                    className={`rounded-full px-3 py-1 text-xs transition-all duration-200 active:scale-95 ${
                      order === dir ? 'bg-primary text-white shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 记录表 */}
        {loading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-12 w-full" />
            ))}
          </div>
        ) : error ? (
          <div className="px-6 py-16 text-center text-sm text-red-500">{error}</div>
        ) : list.length === 0 ? (
          <div className="px-6 py-16 text-center text-fg-muted">
            <ScrollText className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
            <p className="mt-3 text-sm">暂无审计记录</p>
            <p className="mt-1 text-xs">在用户列表里新建 编辑 禁用 删除用户后会写入这里</p>
          </div>
        ) : (
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="whitespace-nowrap border-b border-line bg-bg-secondary text-left text-xs text-fg-muted">
                  <th className="px-4 py-2.5 font-medium">时间</th>
                  <th className="px-4 py-2.5 font-medium">操作</th>
                  <th className="px-4 py-2.5 font-medium">操作人</th>
                  <th className="px-4 py-2.5 font-medium">对象</th>
                  <th className="px-4 py-2.5 font-medium">详情</th>
                  <th className="px-4 py-2.5 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="stagger">
                {list.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b border-line transition-colors duration-200 hover:bg-bg-secondary/60"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-fg-muted">{fmtTime(item.createdAt)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${actionStyle(item.action)}`}
                      >
                        {ACTION_LABELS[item.action] || item.action}
                      </span>
                    </td>
                    <td className="max-w-[160px] truncate px-4 py-3 text-xs">
                      {item.actorName ? `@${item.actorName}` : '系统'}
                    </td>
                    <td className="max-w-[160px] truncate px-4 py-3 text-xs">
                      {item.targetName ? `@${item.targetName}` : '—'}
                    </td>
                    <td className="max-w-[320px] px-4 py-3 text-xs text-fg-muted">
                      <span className="line-clamp-2 break-all">{item.detail || '—'}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-fg-muted">{item.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 分页区 */}
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3 text-xs text-fg-muted sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-center gap-2">
            <span>共 {total} 条</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              aria-label="每页显示条数"
              className="rounded border border-line bg-bg px-2 py-1 text-xs text-fg outline-none transition-all duration-200 focus:border-primary"
            >
              {[20, 50, 100].map((size) => (
                <option key={size} value={size}>
                  每页 {size} 条
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((v) => Math.max(1, v - 1))}
              disabled={page <= 1}
              className="rounded border border-line px-2.5 py-1.5 transition-colors duration-200 hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
            >
              上一页
            </button>
            <span className="px-1 tabular-nums">
              {page} / {pageCount}
            </span>
            <button
              type="button"
              onClick={() => setPage((v) => Math.min(pageCount, v + 1))}
              disabled={page >= pageCount}
              className="rounded border border-line px-2.5 py-1.5 transition-colors duration-200 hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
            >
              下一页
            </button>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" />}
          </div>
        </div>
      </div>
    </div>
  );
}
