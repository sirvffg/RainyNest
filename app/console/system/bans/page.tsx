'use client';

// app/console/system/bans/page.tsx — 封禁管理：审核申诉 / 封禁与解封 IP / 解封账号
// 所有写操作都走 /api/console/bans（服务端校验 user:update 权限）
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  Clock3,
  Globe2,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldBan,
  ShieldOff,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import Modal from '@/components/admin/Modal';
import { useToast } from '@/components/admin/Toast';

interface Appeal {
  id: string;
  /** 申诉编号：用户凭它查询进度 */
  token: string;
  ip: string | null;
  userId: string | null;
  username: string | null;
  /** 申诉人昵称（按 userId / username 补齐） */
  displayName: string | null;
  /** 申诉账号当前是否处于封禁中 */
  accountBanned: boolean;
  /** 当前生效、与本次申诉相关的 IP 封禁 */
  bannedIps: string[];
  contact: string | null;
  content: string;
  /** 提交时的封禁原因快照 */
  banReason: string | null;
  /** 提交时的 IP 归属地快照 */
  location: string | null;
  status: string;
  /** 申诉诉求：ip / user / both */
  target: string;
  reply: string | null;
  createdAt: string;
  handledAt: string | null;
}

interface IpBanRow {
  id: string;
  ip: string;
  reason: string | null;
  expiresAt: string | null;
  createdAt: string;
  users: { id: string; username: string; displayName: string; banned: boolean }[];
}

interface BannedUser {
  id: string;
  username: string;
  displayName: string;
  lastLoginIp: string | null;
  bannedAt: string | null;
  banReason: string | null;
  banExpiresAt: string | null;
}

interface BanLogRow {
  id: string;
  action: string;
  targetType: string;
  target: string;
  targetName: string | null;
  reason: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface Paged<T> {
  total: number;
  page: number;
  size: number;
  items: T[];
}

interface Overview {
  pendingCount: number;
  appeals: Paged<Appeal>;
  ipBans: Paged<IpBanRow>;
  bannedUsers: Paged<BannedUser>;
  logs: Paged<BanLogRow>;
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: '待处理', cls: 'bg-amber-50 text-amber-600 border-amber-200' },
  APPROVED: { label: '已通过', cls: 'bg-emerald-50 text-emerald-600 border-emerald-200' },
  REJECTED: { label: '已驳回', cls: 'bg-red-50 text-red-600 border-red-200' },
};

const ACTION_LABEL: Record<string, string> = {
  'ban-user': '封禁账号',
  'unban-user': '解封账号',
  'ban-ip': '封禁 IP',
  'unban-ip': '解封 IP',
  'appeal-approve': '申诉通过',
  'appeal-reject': '申诉驳回',
  'appeal-delete': '删除申诉',
};

const DURATIONS = [
  { value: 0, label: '永久封禁' },
  { value: 1, label: '1 天' },
  { value: 3, label: '3 天' },
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
];

/** 三个列表分块切换：样式与内容管理的液态玻璃 Tab 一致 */
const SECTION_TABS = [
  { key: 'appeals', label: '封禁申诉', icon: ShieldBan },
  { key: 'ip', label: 'IP 封禁', icon: Globe2 },
  { key: 'users', label: '被封账号', icon: UserRound },
  { key: 'logs', label: '最近操作', icon: History },
] as const;
type SectionKey = (typeof SECTION_TABS)[number]['key'];

function fmt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

/** 到期展示：为空表示永久 */
function fmtExpiry(iso: string | null): string {
  return iso ? fmt(iso) : '永久';
}

const inputCls =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

/** 列表分页条：与文章列表保持一致，单页条数固定，超过一页才出现 */
function Pager({
  page,
  total,
  size,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (page: number) => void;
}) {
  const count = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  return (
    <div className="anim-fade-in flex items-center justify-between px-4 py-3 text-sm text-fg-muted">
      <span>
        第 {Math.min(page, count)} / {count} 页
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          上一页
        </button>
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= count}
          className="rounded border border-line px-3 py-1.5 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          下一页
        </button>
      </div>
    </div>
  );
}

const TARGET_LABEL: Record<string, string> = {
  ip: '仅解封 IP',
  user: '仅解封账号',
  both: '解封 IP 和账号',
};

/** 把 reply 拆成对话：每段以【站长】/【申诉人】/【系统】开头，旧数据无前缀按站长留言处理 */
function parseThread(reply: string | null): { role: 'admin' | 'user'; text: string }[] {
  if (!reply) return [];
  return reply
    .split(/\n{1,2}(?=【站长】|【申诉人】|【系统】)/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (block.startsWith('【申诉人】')) return { role: 'user' as const, text: block.slice(5).trim() };
      if (block.startsWith('【站长】')) return { role: 'admin' as const, text: block.slice(4).trim() };
      if (block.startsWith('【系统】')) return { role: 'admin' as const, text: block.slice(4).trim() };
      return { role: 'admin' as const, text: block };
    });
}

export default function BansPage() {
  const toast = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  // 四块列表各自分页
  const [ipPage, setIpPage] = useState(1);
  const [userPage, setUserPage] = useState(1);
  const [logPage, setLogPage] = useState(1);
  // 分块切换：申诉 / IP 封禁 / 被封账号
  const [activeTab, setActiveTab] = useState<SectionKey>('appeals');
  const tabsNavRef = useRef<HTMLDivElement>(null);
  const tabsAnimatedRef = useRef(false);
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0 });
  const [tabsAnimated, setTabsAnimated] = useState(false);

  // 申诉审核弹窗
  const [replyTarget, setReplyTarget] = useState<Appeal | null>(null);
  const [replyText, setReplyText] = useState('');
  // 通过确认弹窗：可附言，避免误点直接解封
  const [approveTarget, setApproveTarget] = useState<Appeal | null>(null);
  const [approveText, setApproveText] = useState('');
  // 手动封禁 IP 弹窗
  const [ipModal, setIpModal] = useState(false);
  const [ipInput, setIpInput] = useState('');
  const [ipReason, setIpReason] = useState('');
  const [ipDays, setIpDays] = useState(0);
  // 解封账号后：提示是否连 IP 一起解封
  const [ipPrompt, setIpPrompt] = useState<{
    ip: string;
    relatedUsers?: { id: string; username: string; displayName: string; banned: boolean }[];
  } | null>(null);
  // 删除已处理完的申诉记录
  const [deleteTarget, setDeleteTarget] = useState<Appeal | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filter) params.set('status', filter);
      if (query) params.set('q', query);
      params.set('page', String(page));
      params.set('ipPage', String(ipPage));
      params.set('userPage', String(userPage));
      params.set('logPage', String(logPage));
      const res = await fetch(`/api/console/bans?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as Overview);
    } catch {
      toast('封禁数据加载失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [filter, query, page, ipPage, userPage, logPage, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (payload: Record<string, unknown>, successText: string) => {
    if (busy) return null;
    setBusy(true);
    try {
      const res = await fetch('/api/console/bans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        toast(String(body.error || '操作失败'), 'error');
        return null;
      }
      toast(successText, 'success');
      await load();
      return body;
    } catch {
      toast('网络异常 请稍后再试', 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const unbanUser = async (user: BannedUser) => {
    const result = await act({ action: 'unban-user', userId: user.id }, '账号已解封');
    if (result?.ipBanned && result.ip) {
      setIpPrompt({
        ip: String(result.ip),
        relatedUsers: (result.relatedUsers as { id: string; username: string; displayName: string; banned: boolean }[]) || [],
      });
    }
  };

  const submitSearch = () => {
    setPage(1);
    setIpPage(1);
    setUserPage(1);
    setLogPage(1);
    setQuery(search.trim());
  };

  // Tab 滑块定位：跟随当前分块，首次定位后再开启过渡
  const measureTabs = useCallback(() => {
    const nav = tabsNavRef.current;
    const item = nav?.querySelector<HTMLElement>('.glass-tabs-item.is-active');
    if (!nav || !item) return;
    const navRect = nav.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    setTabIndicator({
      left: itemRect.left - navRect.left - nav.clientLeft + nav.scrollLeft - 4,
      width: itemRect.width,
    });
    if (!tabsAnimatedRef.current && itemRect.width > 0) {
      tabsAnimatedRef.current = true;
      window.setTimeout(() => setTabsAnimated(true), 120);
    }
  }, []);

  useLayoutEffect(() => {
    measureTabs();
  }, [measureTabs, activeTab]);

  useEffect(() => {
    const onResize = () => measureTabs();
    window.addEventListener('resize', onResize);
    void document.fonts.ready.then(measureTabs);
    return () => window.removeEventListener('resize', onResize);
  }, [measureTabs]);

  function handleTabsPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--y', `${e.clientY - rect.top}px`);
  }

  return (
    <div className="space-y-4">
      <div className="anim-fade-in-up flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg p-4 sm:p-5">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold">
            <ShieldBan className="h-4 w-4 text-primary" strokeWidth={1.5} />
            封禁管理
          </h1>
          <p className="mt-1 text-xs text-fg-muted">
            待处理申诉 {data?.pendingCount ?? 0} 条 · IP 封禁 {data?.ipBans.total ?? 0} 条 · 被封账号 {data?.bannedUsers.total ?? 0} 个
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitSearch();
              }}
              placeholder="搜索用户名 / IP / 内容"
              className="w-44 rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            <button
              type="button"
              onClick={submitSearch}
              title="搜索"
              className="rounded border border-line p-1.5 text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setIpInput('');
              setIpReason('');
              setIpDays(0);
              setIpModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
          >
            <Globe2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            封禁 IP
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            刷新
          </button>
        </div>
      </div>

      {/* 分块切换：三个列表分开，液态玻璃滑块与内容管理保持一致 */}
      <div
        ref={tabsNavRef}
        role="tablist"
        aria-label="封禁分块"
        onPointerMove={handleTabsPointerMove}
        className="glass-tabs glass-tabs--sm anim-fade-in-up"
      >
        <span
          aria-hidden="true"
          className={`glass-tabs-indicator ${tabsAnimated ? '' : 'glass-tabs-indicator--instant'}`}
          style={{ width: tabIndicator.width, transform: `translateX(${tabIndicator.left}px)` }}
        />
        {SECTION_TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`glass-tabs-item ${activeTab === key ? 'is-active' : ''}`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* 申诉列表 */}
      {activeTab === 'appeals' && (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">封禁申诉</h2>
          <div className="flex gap-1 rounded border border-line p-0.5">
            {[
              { key: '', label: '全部' },
              { key: 'PENDING', label: '待处理' },
              { key: 'APPROVED', label: '已通过' },
              { key: 'REJECTED', label: '已驳回' },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setFilter(tab.key);
                  setPage(1);
                }}
                className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                  filter === tab.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading && !data ? (
          <div className="flex items-center justify-center py-12 text-xs text-fg-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在加载
          </div>
        ) : (data?.appeals.items.length ?? 0) === 0 ? (
          <div className="py-12 text-center text-xs text-fg-muted">暂无申诉</div>
        ) : (
          <div className="divide-y divide-line/60">
            {data?.appeals.items.map((appeal) => {
              const meta = STATUS_META[appeal.status] || STATUS_META.PENDING;
              const thread = parseThread(appeal.reply);
              return (
                <div key={appeal.id} className="px-4 py-3 transition-colors duration-200 hover:bg-bg-secondary/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] ${meta.cls}`}>
                        {meta.label}
                      </span>
                      <span className="rounded-full border border-line bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                        诉求：{TARGET_LABEL[appeal.target] || '解封 IP 和账号'}
                      </span>
                      {appeal.bannedIps.length > 0 && (
                        <span
                          title="当前生效、与本次申诉相关的 IP 封禁"
                          className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-600"
                        >
                          <Globe2 className="h-3 w-3" strokeWidth={1.5} />
                          封禁 IP：{appeal.bannedIps.join('、')}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 font-medium">
                        <UserRound className="h-3 w-3" strokeWidth={1.5} />
                        {appeal.displayName || appeal.username || '匿名访客'}
                        {appeal.username && (
                          <span className="font-mono font-normal text-fg-muted">@{appeal.username}</span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-fg-muted">
                        <Globe2 className="h-3 w-3" strokeWidth={1.5} />
                        {appeal.ip || '未知 IP'}
                        {appeal.location ? ` · ${appeal.location}` : ''}
                      </span>
                      {appeal.contact && <span className="text-fg-muted">联系：{appeal.contact}</span>}
                      <span className="inline-flex items-center gap-1 text-fg-muted">
                        <Clock3 className="h-3 w-3" strokeWidth={1.5} />
                        {fmt(appeal.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {appeal.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setApproveTarget(appeal);
                              setApproveText('');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 px-2 py-1 text-[11px] text-emerald-600 transition-all duration-200 hover:bg-emerald-50 active:scale-95 disabled:opacity-60"
                          >
                            <Check className="h-3 w-3" strokeWidth={2} />
                            通过 · {TARGET_LABEL[appeal.target] || '解封 IP 和账号'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTarget(appeal);
                              setReplyText('');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                          >
                            <X className="h-3 w-3" strokeWidth={2} />
                            驳回
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTarget(appeal);
                          setReplyText('');
                        }}
                        className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                      >
                        <MessageSquare className="h-3 w-3" strokeWidth={1.5} />
                        留言
                      </button>
                      {appeal.status !== 'PENDING' && (
                        <button
                          type="button"
                          title="删除记录"
                          onClick={() => setDeleteTarget(appeal)}
                          className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-red-200 hover:text-red-500 active:scale-95"
                        >
                          <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                          删除
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{appeal.content}</p>
                  <div className="mt-1.5 text-[11px] text-fg-muted">
                    封禁原因：{appeal.banReason || '未填写'}
                  </div>
                  {thread.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {thread.map((msg, i) => (
                        <div
                          key={i}
                          className={`rounded px-3 py-2 text-xs ${
                            msg.role === 'admin'
                              ? 'border border-primary/20 bg-primary/5'
                              : 'border border-line bg-bg-secondary/50'
                          }`}
                        >
                          <span className="mr-1 text-[11px] font-medium text-fg-muted">
                            {msg.role === 'admin' ? '站长' : '申诉人'}：
                          </span>
                          <span className="whitespace-pre-wrap">{msg.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 分页：申诉量大的站点不能只显示前 100 条 */}
        {data && (
          <Pager
            page={page}
            total={data.appeals.total}
            size={data.appeals.size}
            onChange={(next) => {
              if (!loading) setPage(next);
            }}
          />
        )}
      </div>
      )}

      {/* IP 封禁 */}
      {activeTab === 'ip' && (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">IP 封禁</h2>
        {(data?.ipBans.items.length ?? 0) === 0 ? (
          <div className="py-10 text-center text-xs text-fg-muted">暂无 IP 封禁</div>
        ) : (
          <div className="divide-y divide-line/60">
            {data?.ipBans.items.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0 text-xs">
                  <span className="font-mono font-medium">{row.ip}</span>
                  <span className="ml-2 text-fg-muted">{row.reason || '未填写原因'}</span>
                  <span className="ml-2 text-fg-muted">到期：{fmtExpiry(row.expiresAt)}</span>
                  <span className="ml-2 text-fg-muted">封禁于 {fmt(row.createdAt)}</span>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-fg-muted">关联账号</span>
                    {row.users.length === 0 ? (
                      <span className="text-fg-muted/70">无</span>
                    ) : (
                      row.users.map((u) => (
                        <span
                          key={u.id}
                          title={u.banned ? '该账号当前仍在封禁中' : undefined}
                          className={`rounded border px-1.5 py-0.5 ${
                            u.banned
                              ? 'border-red-200 bg-red-50 text-red-600'
                              : 'border-line bg-bg-secondary text-fg-muted'
                          }`}
                        >
                          @{u.username}
                          {u.banned && ' 封禁中'}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act({ action: 'unban-ip', ip: row.ip }, 'IP 已解封')}
                  className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                >
                  <ShieldOff className="h-3 w-3" strokeWidth={1.5} />
                  解封
                </button>
              </div>
            ))}
          </div>
        )}
        {data && (
          <Pager
            page={ipPage}
            total={data.ipBans.total}
            size={data.ipBans.size}
            onChange={(next) => {
              if (!loading) setIpPage(next);
            }}
          />
        )}
      </div>
      )}

      {/* 被封账号 */}
      {activeTab === 'users' && (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">被封账号</h2>
        {(data?.bannedUsers.items.length ?? 0) === 0 ? (
          <div className="py-10 text-center text-xs text-fg-muted">暂无被封账号</div>
        ) : (
          <div className="divide-y divide-line/60">
            {data?.bannedUsers.items.map((user) => (
              <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0 text-xs">
                  <span className="font-medium">{user.displayName || user.username}</span>
                  <span className="ml-1.5 font-mono text-fg-muted">@{user.username}</span>
                  <span className="ml-2 text-fg-muted">{user.banReason || '未填写原因'}</span>
                  <span className="ml-2 text-fg-muted">最近 IP：{user.lastLoginIp || '未知'}</span>
                  <span className="ml-2 text-fg-muted">到期：{fmtExpiry(user.banExpiresAt)}</span>
                  <span className="ml-2 text-fg-muted">封禁于 {fmt(user.bannedAt)}</span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void unbanUser(user)}
                  className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                >
                  <ShieldOff className="h-3 w-3" strokeWidth={1.5} />
                  解封账号
                </button>
              </div>
            ))}
          </div>
        )}
        {data && (
          <Pager
            page={userPage}
            total={data.bannedUsers.total}
            size={data.bannedUsers.size}
            onChange={(next) => {
              if (!loading) setUserPage(next);
            }}
          />
        )}
      </div>
      )}

      {/* 操作日志：解封会清空账号上的封禁字段，历史只能从这里追溯 */}
      {activeTab === 'logs' && (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg">
        <h2 className="flex items-center gap-1.5 border-b border-line px-4 py-3 text-sm font-semibold">
          <History className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.5} />
          最近操作
        </h2>
        {(data?.logs.items.length ?? 0) === 0 ? (
          <div className="py-8 text-center text-xs text-fg-muted">暂无操作记录</div>
        ) : (
          <div className="divide-y divide-line/60">
            {data?.logs.items.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[11px]">
                <span className="rounded border border-line bg-bg-secondary px-1.5 py-0.5 text-fg-muted">
                  {ACTION_LABEL[log.action] || log.action}
                </span>
                <span className="font-mono text-fg">{log.targetName || log.target}</span>
                {log.reason && <span className="text-fg-muted">原因：{log.reason}</span>}
                {log.action.startsWith('ban') && (
                  <span className="text-fg-muted">到期：{fmtExpiry(log.expiresAt)}</span>
                )}
                <span className="ml-auto text-fg-muted">{fmt(log.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
        {data && (
          <Pager
            page={logPage}
            total={data.logs.total}
            size={data.logs.size}
            onChange={(next) => {
              if (!loading) setLogPage(next);
            }}
          />
        )}
      </div>
      )}

      {/* 留言 / 驳回弹窗 */}
      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={replyTarget?.status === 'PENDING' ? '审核申诉' : '给申诉人留言'}
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            {replyTarget?.status === 'PENDING' && (
              <button
                type="button"
                disabled={busy || replyText.trim().length < 2}
                onClick={async () => {
                  const target = replyTarget;
                  if (!target) return;
                  const ok = await act(
                    { action: 'appeal-reject', appealId: target.id, reply: replyText.trim() },
                    '申诉已驳回'
                  );
                  if (ok) setReplyTarget(null);
                }}
                className="inline-flex items-center gap-1 rounded border border-red-200 px-3 py-1.5 text-xs text-red-600 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
              >
                驳回申诉
              </button>
            )}
            <button
              type="button"
              disabled={busy || replyText.trim().length < 1}
              onClick={async () => {
                const target = replyTarget;
                if (!target) return;
                const ok = await act(
                  { action: 'appeal-reply', appealId: target.id, reply: replyText.trim() },
                  '留言已发送'
                );
                if (ok) setReplyTarget(null);
              }}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1 disabled:opacity-60"
            >
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} />
              发送留言
            </button>
          </div>
        }
      >
        <p className="mb-2 text-xs text-fg-muted">
          留言会直接显示在对方的封禁申诉页，可用于补充说明或要求提供更多信息。
        </p>
        <textarea
          value={replyText}
          onChange={(e) => setReplyText(e.target.value)}
          rows={5}
          maxLength={500}
          className={`${inputCls} resize-y`}
          placeholder="填写留言内容"
        />
      </Modal>

      {/* 通过确认：避免误点直接解封，可顺手附一句处理说明 */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title="确认通过申诉"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setApproveTarget(null)}
              className="rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const target = approveTarget;
                if (!target) return;
                const result = await act(
                  {
                    action: 'appeal-approve',
                    appealId: target.id,
                    reply: approveText.trim() || undefined,
                  },
                  '申诉已通过'
                );
                if (result) {
                  setApproveTarget(null);
                  if (result.ipBanned && result.ip) setIpPrompt({ ip: String(result.ip) });
                }
              }}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1 disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2} />
              确认通过
            </button>
          </div>
        }
      >
        <p className="text-sm text-fg-muted">
          将按诉求「{approveTarget ? TARGET_LABEL[approveTarget.target] || '解封 IP 和账号' : ''}」解除封禁，
          并通过邮件 / 站内消息通知申诉人。
        </p>
        <textarea
          value={approveText}
          onChange={(e) => setApproveText(e.target.value)}
          rows={3}
          maxLength={500}
          className={`${inputCls} mt-3 resize-y`}
          placeholder="附言（选填，会显示在申诉页）"
        />
      </Modal>

      {/* 手动封禁 IP */}
      <Modal
        open={ipModal}
        onClose={() => setIpModal(false)}
        title="封禁 IP"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIpModal(false)}
              className="rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy || ipInput.trim().length < 3}
              onClick={async () => {
                const ok = await act(
                  { action: 'ban-ip', ip: ipInput.trim(), reason: ipReason.trim(), durationDays: ipDays },
                  'IP 已封禁'
                );
                if (ok) setIpModal(false);
              }}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1 disabled:opacity-60"
            >
              <ShieldBan className="h-3.5 w-3.5" strokeWidth={1.5} />
              确认封禁
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-fg-muted">IP 地址</label>
            <input
              value={ipInput}
              onChange={(e) => setIpInput(e.target.value)}
              className={`${inputCls} font-mono`}
              placeholder="例如 203.0.113.7"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">封禁原因（选填，会显示在申诉页）</label>
            <input
              value={ipReason}
              onChange={(e) => setIpReason(e.target.value)}
              className={inputCls}
              placeholder="例如 批量爬取内容"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">封禁时长</label>
            <select
              value={ipDays}
              onChange={(e) => setIpDays(Number(e.target.value) || 0)}
              className={inputCls}
            >
              {DURATIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <p className="text-[11px] text-fg-muted">
            本机回环地址（127.0.0.1 / ::1）不能封禁；共享出口 IP 会连带拦截同网络的其他访客。
          </p>
        </div>
      </Modal>

      {/* 解封账号后：提示是否连 IP 一起解封 */}
      <Modal
        open={Boolean(ipPrompt)}
        onClose={() => setIpPrompt(null)}
        title="该 IP 仍在封禁中"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIpPrompt(null)}
              className="rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              只解封账号
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const target = ipPrompt;
                if (!target) return;
                const ok = await act({ action: 'unban-ip', ip: target.ip }, 'IP 已解封');
                if (ok) setIpPrompt(null);
              }}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1 disabled:opacity-60"
            >
              <ShieldOff className="h-3.5 w-3.5" strokeWidth={1.5} />
              一起解封该 IP
            </button>
          </div>
        }
      >
        <p className="text-sm">
          IP <span className="font-mono font-medium">{ipPrompt?.ip}</span> 仍处于封禁状态，
          该 IP 下的访客无法访问本站。
        </p>
        {(ipPrompt?.relatedUsers?.length ?? 0) > 0 && (
          <div className="mt-3 rounded border border-line bg-bg-secondary/50 p-3 text-xs">
            <div className="mb-1 text-fg-muted">此 IP 关联的账号：</div>
            <div className="flex flex-wrap gap-1.5">
              {ipPrompt?.relatedUsers?.map((u) => (
                <span key={u.id} className="rounded-full bg-bg px-2 py-0.5">
                  @{u.username}
                  {u.banned ? '（封禁中）' : ''}
                </span>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* 删除已处理完的申诉记录 */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="删除申诉记录"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const target = deleteTarget;
                if (!target) return;
                const ok = await act({ action: 'appeal-delete', appealId: target.id }, '申诉记录已删除');
                if (ok) setDeleteTarget(null);
              }}
              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-600 transition-all duration-200 hover:bg-red-100 active:scale-95 disabled:opacity-60"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              确认删除
            </button>
          </div>
        }
      >
        <p className="text-sm text-fg-muted">
          将永久删除这条
          {deleteTarget?.status === 'APPROVED' ? '已通过' : '已驳回'}
          的申诉记录
          {deleteTarget?.token ? `（编号 ${deleteTarget.token.slice(0, 8).toUpperCase()}）` : ''}。
        </p>
        <p className="mt-2 text-xs text-fg-muted">
          删除后对方无法再凭申诉编号或浏览器凭证查看这条记录，封禁状态本身不受影响；删除动作会写入操作日志。
        </p>
      </Modal>
    </div>
  );
}
