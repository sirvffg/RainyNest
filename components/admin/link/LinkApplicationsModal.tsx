'use client';

// components/admin/link/LinkApplicationsModal.tsx — 友链申请审核
import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import Modal from '@/components/admin/Modal';

interface Application {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  email: string | null;
  status: string;
  createdAt: string;
}

const TABS = [
  { label: '待审核', value: 'PENDING' },
  { label: '已通过', value: 'APPROVED' },
  { label: '已拒绝', value: 'REJECTED' },
  { label: '全部', value: 'ALL' },
];

interface Props {
  open: boolean;
  groups: { id: string; name: string }[];
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}

export default function LinkApplicationsModal({ open, groups, onClose, onChanged, onError }: Props) {
  const [tab, setTab] = useState('PENDING');
  const [list, setList] = useState<Application[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState('');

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

  async function review(id: string, action: 'approve' | 'reject') {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/links/applications/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, groupId: action === 'approve' ? groupId || null : null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '操作失败');
      onChanged(action === 'approve' ? '已通过申请并生成友链' : '已拒绝申请');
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

  return (
    <Modal open={open} onClose={onClose} title="友链申请" maxWidth="max-w-3xl">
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
            通过时放入
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="rounded border border-line bg-bg px-2 py-1 text-xs"
            >
              <option value="">未分组</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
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
                        onClick={() => review(item.id, 'approve')}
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
      </div>
    </Modal>
  );
}
