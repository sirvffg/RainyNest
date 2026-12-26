'use client';

// components/admin/link/LinkApplicationsModal.tsx — 友链申请审核
import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Eye, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import Modal from '@/components/admin/Modal';
import Select from '@/components/admin/Select';

interface Application {
  id: string;
  name: string;
  url: string;
  /** 友链页面（反链检测页），审核通过后写入友链 */
  backlinkUrl: string | null;
  logo: string | null;
  description: string | null;
  email: string | null;
  feedUrls: string | null;
  status: string;
  source: string;
  ip: string | null;
  userAgent: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

const SOURCE_LABELS: Record<string, string> = {
  FORM: '前台表单',
  COMMENT: '评论识别',
  ADMIN: '后台添加',
};

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN');
}

/** 解析申请里可能存的订阅地址（JSON 数组或换行分隔） */
function readFeedUrls(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    /* 非 JSON 时按换行拆分 */
  }
  return raw.split(/\s+/).filter(Boolean);
}

/** 申请详情卡：通过弹窗与详情弹窗共用 */
function ApplicationDetailCard({ app }: { app: Application }) {
  // 归属地按需查询：走系统统一的 /api/geo/ip（本地 ip2region 库），失败只显示暂无
  const [geo, setGeo] = useState<{ location: string | null; isp: string | null } | 'loading'>('loading');

  useEffect(() => {
    if (!app.ip) return;
    let alive = true;
    setGeo('loading');
    fetch(`/api/geo/ip?ip=${encodeURIComponent(app.ip)}`)
      .then((res) => (res.ok ? res.json() : { location: null, isp: null }))
      .then((data) => {
        if (alive) setGeo({ location: data?.location ?? null, isp: data?.isp ?? null });
      })
      .catch(() => {
        if (alive) setGeo({ location: null, isp: null });
      });
    return () => {
      alive = false;
    };
  }, [app.ip]);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 rounded border border-line bg-bg-secondary/40 p-3">
        {app.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={app.logo} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
        ) : (
          <span className="h-10 w-10 shrink-0 rounded bg-bg" />
        )}
        <div className="min-w-0">
          {app.url ? (
            <>
              <a
                href={app.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1 text-sm font-medium transition-colors duration-200 hover:text-primary"
              >
                <span className="truncate">{app.name}</span>
                <ExternalLink className="h-3 w-3 shrink-0 text-fg-muted" />
              </a>
              <p className="mt-0.5 break-all text-xs text-fg-muted">{app.url}</p>
            </>
          ) : (
            <p className="text-sm font-medium">
              {app.name}
              <span className="ml-1.5 text-xs text-fg-muted">未填写站点地址</span>
            </p>
          )}
          {app.description && (
            <p className="mt-1.5 line-clamp-3 text-xs text-fg-muted">{app.description}</p>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
        <dt className="text-fg-muted">状态</dt>
        <dd>
          {app.status === 'PENDING' ? '待审核' : app.status === 'APPROVED' ? '已通过' : '已拒绝'}
        </dd>

        <dt className="text-fg-muted">来源</dt>
        <dd>{SOURCE_LABELS[app.source] ?? app.source}</dd>

        <dt className="text-fg-muted">提交时间</dt>
        <dd>{formatDateTime(app.createdAt)}</dd>

        {app.reviewedAt && (
          <>
            <dt className="text-fg-muted">审核时间</dt>
            <dd>{formatDateTime(app.reviewedAt)}</dd>
          </>
        )}

        <dt className="text-fg-muted">邮箱</dt>
        <dd className="break-all">{app.email || '未填写'}</dd>

        <dt className="text-fg-muted">友链页面</dt>
        <dd className="break-all">{app.backlinkUrl || '未填写'}</dd>

        {readFeedUrls(app.feedUrls).length > 0 && (
          <>
            <dt className="text-fg-muted">订阅地址</dt>
            <dd className="space-y-0.5 break-all">
              {readFeedUrls(app.feedUrls).map((feed) => (
                <p key={feed}>{feed}</p>
              ))}
            </dd>
          </>
        )}

        <dt className="text-fg-muted">IP 地址</dt>
        <dd>{app.ip || '未知'}</dd>

        {app.ip && (
          <>
            <dt className="text-fg-muted">归属地</dt>
            <dd className="break-all">
              {geo === 'loading' ? (
                <span className="text-fg-muted">查询中…</span>
              ) : geo.location ? (
                <>
                  {geo.location}
                  {geo.isp && <span className="text-fg-muted"> · {geo.isp}</span>}
                </>
              ) : (
                <span className="text-fg-muted">暂无归属地</span>
              )}
            </dd>
          </>
        )}

        <dt className="text-fg-muted">浏览器</dt>
        <dd className="break-all text-fg-muted">{app.userAgent || '未知'}</dd>

        {app.reviewNote && (
          <>
            <dt className="text-fg-muted">审核备注</dt>
            <dd>{app.reviewNote}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

const TABS = [
  { label: '待审核', value: 'PENDING' },
  { label: '已通过', value: 'APPROVED' },
  { label: '已拒绝', value: 'REJECTED' },
  { label: '全部', value: 'ALL' },
];

interface Props {
  open?: boolean;
  groups: { id: string; name: string }[];
  onClose?: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
  /** page：作为独立页面渲染；modal：弹窗（默认） */
  variant?: 'modal' | 'page';
}

export default function LinkApplicationsModal({
  open = true,
  groups,
  onClose,
  onChanged,
  onError,
  variant = 'modal',
}: Props) {
  const [tab, setTab] = useState('PENDING');
  const [list, setList] = useState<Application[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState('');
  // 点击「通过」先弹窗确认放入哪个分组
  const [approveTarget, setApproveTarget] = useState<Application | null>(null);
  // 通过申请时可直接修正友链页面（写入反链检测页）
  const [approveBacklink, setApproveBacklink] = useState('');
  // 单独的详情卡
  const [detailTarget, setDetailTarget] = useState<Application | null>(null);

  const load = useCallback(
    async (status: string) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/links/applications?status=${status}&size=50`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '加载失败');
        setList(data.list ?? []);
        setCounts(data.counts ?? {});
      } catch (err) {
        onError((err as Error).message);
      }
      setLoading(false);
    },
    [onError]
  );

  useEffect(() => {
    if (open) load(tab);
  }, [open, tab, load]);

  async function review(id: string, action: 'approve' | 'reject', targetGroupId = '', targetBacklink = '') {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/links/applications/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          groupId: action === 'approve' ? targetGroupId || null : null,
          backlinkUrl: action === 'approve' && targetBacklink.trim() ? targetBacklink.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '操作失败');
      onChanged(action === 'approve' ? '已通过申请并生成友链' : '已拒绝申请');
      setApproveTarget(null);
      await load(tab);
    } catch (err) {
      onError((err as Error).message);
    }
    setBusyId(null);
  }

  async function remove(id: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/links/applications/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || '删除失败');
      }
      onChanged('申请记录已删除');
      await load(tab);
    } catch (err) {
      onError((err as Error).message);
    }
    setBusyId(null);
  }

  const body = (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1.5">
            {TABS.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setTab(item.value)}
                className={`rounded px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                  tab === item.value
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                {item.label}
                {counts[item.value] ? ` (${counts[item.value]})` : ''}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-xs text-fg-muted">
            <button
              type="button"
              onClick={() => load(tab)}
              title="刷新"
              className="rounded p-1.5 transition-all duration-200 hover:bg-bg-secondary active:scale-90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-16 w-full" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <p className="rounded border border-dashed border-line py-10 text-center text-sm text-fg-muted">
            暂无申请
          </p>
        ) : (
          <div className="stagger space-y-2">
            {list.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-3 rounded border border-line bg-bg p-3 transition-all duration-200 hover:border-primary/40"
              >
                {item.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.logo} alt={item.name} className="h-9 w-9 shrink-0 rounded object-cover" />
                ) : (
                  <span className="h-9 w-9 shrink-0 rounded bg-bg-secondary" />
                )}
                <div className="min-w-0 flex-1">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-sm font-medium transition-colors duration-200 hover:text-primary"
                  >
                    {item.name}
                    <ExternalLink className="h-3 w-3 text-fg-muted" />
                  </a>
                  <p className="truncate text-xs text-fg-muted">
                    {item.email ? `${item.email} · ` : ''}
                    {item.description || item.url}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {item.status === 'PENDING' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setGroupId('');
                          setApproveBacklink(item.backlinkUrl ?? '');
                          setApproveTarget(item);
                        }}
                        disabled={busyId === item.id}
                        className="inline-flex items-center gap-1 rounded bg-primary/10 px-2.5 py-1.5 text-xs text-primary transition-all duration-200 hover:bg-primary/20 active:scale-95 disabled:opacity-60"
                      >
                        {busyId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                        通过
                      </button>
                      <button
                        type="button"
                        onClick={() => review(item.id, 'reject')}
                        disabled={busyId === item.id}
                        className="inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:opacity-60"
                      >
                        <X className="h-3.5 w-3.5" />
                        拒绝
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setDetailTarget(item)}
                    title="查看详情"
                    className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(item.id)}
                    title="删除记录"
                    disabled={busyId === item.id}
                    className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90 disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 通过申请：先选放入的分组再确认 */}
        <Modal
          open={!!approveTarget}
          onClose={() => setApproveTarget(null)}
          title="通过友链申请"
          maxWidth="max-w-lg"
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => approveTarget && review(approveTarget.id, 'approve', groupId, approveBacklink)}
                disabled={!approveTarget || busyId === approveTarget.id}
                className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm text-white transition-all duration-200 hover:opacity-90 active:scale-95 disabled:opacity-60"
              >
                {busyId === approveTarget?.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                通过并创建友链
              </button>
            </div>
          }
        >
          {approveTarget && (
            <div className="space-y-4">
              <ApplicationDetailCard app={approveTarget} />

              <div className="border-t border-line pt-3">
                <p className="mb-1.5 text-xs text-fg-muted">放入分组</p>
                <Select
                  value={groupId}
                  onChange={setGroupId}
                  options={[
                    { value: '', label: '未分组' },
                    ...groups.map((group) => ({ value: group.id, label: group.name })),
                  ]}
                  className="w-full"
                  ariaLabel="通过申请时放入的分组"
                />
              </div>
              <div className="border-t border-line pt-3">
                <p className="mb-1.5 text-xs text-fg-muted">友链页面（反链检测页）</p>
                <input
                  value={approveBacklink}
                  onChange={(e) => setApproveBacklink(e.target.value)}
                  placeholder="如 example.com/links 留空则不配置"
                  maxLength={2048}
                  className="w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </div>
              <p className="text-xs text-fg-muted">通过后会立即创建一条已发布的友链，并出现在前台友链墙。</p>
            </div>
          )}
        </Modal>

        {/* 申请详情：列表行上的「详情」入口 */}
        <Modal
          open={!!detailTarget}
          onClose={() => setDetailTarget(null)}
          title="申请详情"
          maxWidth="max-w-lg"
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
              >
                关闭
              </button>
              {detailTarget?.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailTarget;
                    setDetailTarget(null);
                    setGroupId('');
                    setApproveBacklink(target.backlinkUrl ?? '');
                    setApproveTarget(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm text-white transition-all duration-200 hover:opacity-90 active:scale-95"
                >
                  <Check className="h-4 w-4" />
                  通过
                </button>
              )}
            </div>
          }
        >
          {detailTarget && <ApplicationDetailCard app={detailTarget} />}
        </Modal>
      </div>
  );

  if (variant === 'page') {
    return <div className="anim-fade-in-up">{body}</div>;
  }
  return (
    <Modal open={open} onClose={onClose ?? (() => {})} title="友链申请" maxWidth="max-w-3xl">
      {body}
    </Modal>
  );
}
