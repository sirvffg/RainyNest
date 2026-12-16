'use client';

// app/console/links/page.tsx — 友链管理：分组、拖拽排序、批量操作、导入、检测与申请审核
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  Globe,
  GripVertical,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import LinkEditor, { type LinkEditorItem } from '@/components/admin/link/LinkEditor';
import LinkImportModal from '@/components/admin/link/LinkImportModal';
import LinkApplicationsModal from '@/components/admin/link/LinkApplicationsModal';

interface LinkRow {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  groupId: string | null;
  order: number;
  status: string;
  checkState: string;
  checkStatusCode: number | null;
  checkError: string | null;
  checkedAt: string | null;
  backlinkScanUrl: string | null;
  backlinkState: string;
}

interface GroupRow {
  id: string;
  name: string;
  order: number;
  _count?: { links: number };
}

type FilterKey = 'all' | 'published' | 'hidden' | 'error' | 'nobacklink';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'published', label: '已发布' },
  { key: 'hidden', label: '已隐藏' },
  { key: 'error', label: '访问异常' },
  { key: 'nobacklink', label: '无正常反链' },
];

export default function LinksPage() {
  return (
    <ToastProvider>
      <LinksContent />
    </ToastProvider>
  );
}

function LinksContent() {
  const toast = useToast();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeGroup, setActiveGroup] = useState('all');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState<LinkRow | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [groupModal, setGroupModal] = useState<{ mode: 'create' | 'edit'; id?: string; name: string } | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<LinkRow | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupRow | null>(null);
  const [verifying, setVerifying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [linksRes, groupsRes, appsRes] = await Promise.all([
        fetch('/api/links', { cache: 'no-store' }),
        fetch('/api/links/groups', { cache: 'no-store' }),
        fetch('/api/links/applications?status=PENDING&size=1'),
      ]);
      const linksData = await linksRes.json();
      const groupsData = await groupsRes.json();
      setLinks(linksData.list ?? []);
      setGroups(groupsData.list ?? []);
      if (appsRes.ok) {
        const appsData = await appsRes.json();
        setPendingCount(appsData.total ?? 0);
      } else {
        setPendingCount(0);
      }
    } catch {
      toast('加载友链失败', 'error');
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // 支持从邮件/其它入口直接打开审核面板
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'applications') {
      setAppsOpen(true);
    }
  }, []);

  const groupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups]);

  const groupOf = useCallback(
    (link: LinkRow) => (link.groupId && groupIds.has(link.groupId) ? link.groupId : null),
    [groupIds]
  );

  const visible = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return links.filter((link) => {
      if (activeGroup === 'ungrouped') {
        if (groupOf(link) !== null) return false;
      } else if (activeGroup !== 'all' && groupOf(link) !== activeGroup) {
        return false;
      }
      if (filter === 'published' && link.status !== 'PUBLISHED') return false;
      if (filter === 'hidden' && link.status === 'PUBLISHED') return false;
      if (filter === 'error' && link.checkState !== 'INACCESSIBLE') return false;
      if (filter === 'nobacklink' && link.backlinkState !== 'MISSING') return false;
      if (kw) {
        const hay = `${link.name} ${link.url} ${link.description ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [links, activeGroup, filter, keyword, groupOf]);

  const canDrag = activeGroup !== 'all' && filter === 'all' && !keyword.trim();

  useEffect(() => {
    setSelected(new Set());
  }, [activeGroup, filter, keyword]);

  async function handleDrop(target: LinkRow) {
    setDropId(null);
    const sourceId = dragId;
    setDragId(null);
    if (!sourceId || sourceId === target.id) return;

    const ordered = [...visible];
    const from = ordered.findIndex((item) => item.id === sourceId);
    const to = ordered.findIndex((item) => item.id === target.id);
    if (from < 0 || to < 0) return;
    const [moved] = ordered.splice(from, 1);
    ordered.splice(to, 0, moved);

    setLinks((prev) => {
      const map = new Map(ordered.map((item, index) => [item.id, index]));
      return prev.map((item) => (map.has(item.id) ? { ...item, order: map.get(item.id)! } : item));
    });

    try {
      const res = await fetch('/api/links/sort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'links', ids: ordered.map((item) => item.id) }),
      });
      if (!res.ok) throw new Error('排序保存失败');
    } catch (err) {
      toast((err as Error).message, 'error');
      load();
    }
  }

  async function batch(action: 'publish' | 'hide' | 'delete' | 'move', groupId?: string | null) {
    const ids = [...selected];
    if (ids.length === 0) return;
    try {
      const res = await fetch('/api/links/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action, groupId: groupId ?? null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '批量操作失败');
      toast(`已处理 ${data.affected ?? ids.length} 条友链`);
      setSelected(new Set());
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function verify(ids?: string[]) {
    if (verifying) return;
    setVerifying(true);
    try {
      const res = await fetch('/api/links/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ids?.length ? { ids } : { all: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '检测失败');
      toast(`检测完成：正常 ${data.accessible} 条，异常 ${data.inaccessible} 条`);
      await load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
    setVerifying(false);
  }

  async function saveGroup(name: string) {
    if (!name.trim()) {
      toast('请填写分组名称', 'error');
      return;
    }
    try {
      const isEdit = groupModal?.mode === 'edit';
      const res = await fetch(isEdit ? `/api/links/groups/${groupModal?.id}` : '/api/links/groups', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      toast(isEdit ? '分组已更新' : '分组已创建');
      setGroupModal(null);
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function removeGroup(deleteLinks: boolean) {
    if (!deleteGroup) return;
    try {
      const res = await fetch(
        `/api/links/groups/${deleteGroup.id}${deleteLinks ? '?deleteLinks=1' : ''}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '删除失败');
      toast(deleteLinks ? '分组与组内友链已删除' : '分组已删除，组内友链转为未分组');
      setDeleteGroup(null);
      if (activeGroup === deleteGroup.id) setActiveGroup('all');
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function removeLink() {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/links/${deleteTarget.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('删除失败');
      toast('友链已删除');
      if (editing?.id === deleteTarget.id) setEditing(null);
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allSelected = visible.length > 0 && visible.every((item) => selected.has(item.id));

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <LinkEditor
          key={editing?.id ?? 'new'}
          groups={groups}
          editing={editing as LinkEditorItem | null}
          defaultGroupId={activeGroup !== 'all' && activeGroup !== 'ungrouped' ? activeGroup : null}
          onSaved={(message) => {
            toast(message);
            setEditing(null);
            load();
          }}
          onError={(message) => toast(message, 'error')}
          onCancel={() => setEditing(null)}
        />

        <div className="space-y-3">
          {/* 工具条 */}
          <div className="anim-fade-in-up flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg p-3">
            <button
              type="button"
              onClick={() => setGroupModal({ mode: 'create', name: '' })}
              className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              新建分组
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
            >
              <Upload className="h-3.5 w-3.5" />
              批量导入
            </button>
            <button
              type="button"
              onClick={() => setAppsOpen(true)}
              className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
            >
              <Inbox className="h-3.5 w-3.5" />
              友链申请
              {pendingCount > 0 && (
                <span className="rounded-full bg-primary/10 px-1.5 text-[10px] font-medium text-primary">
                  {pendingCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => verify()}
              disabled={verifying}
              className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-60"
            >
              {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
              检测全部
            </button>

            <div className="ml-auto flex items-center gap-2">
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索名称或地址"
                className="w-36 rounded border border-line bg-bg px-2.5 py-1.5 text-xs outline-none transition-all duration-200 focus:border-primary sm:w-44"
              />
              <button
                type="button"
                onClick={load}
                title="刷新"
                className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-90"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* 分组与状态筛选 */}
          <div className="anim-fade-in-up flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', name: `全部 ${links.length}` },
              { id: 'ungrouped', name: `未分组 ${links.filter((l) => groupOf(l) === null).length}` },
              ...groups.map((group) => ({
                id: group.id,
                name: `${group.name} ${links.filter((l) => groupOf(l) === group.id).length}`,
              })),
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveGroup(tab.id);
                  setEditing(null);
                }}
                className={`rounded-full px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                  activeGroup === tab.id
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-fg-muted hover:bg-bg-secondary'
                }`}
              >
                {tab.name}
              </button>
            ))}
            {activeGroup !== 'all' && activeGroup !== 'ungrouped' && (
              <span className="ml-1 flex items-center gap-0.5">
                <button
                  type="button"
                  title="重命名分组"
                  onClick={() => {
                    const group = groups.find((g) => g.id === activeGroup);
                    setGroupModal({ mode: 'edit', id: activeGroup, name: group?.name ?? '' });
                  }}
                  className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="删除分组"
                  onClick={() => setDeleteGroup(groups.find((g) => g.id === activeGroup) ?? null)}
                  className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                  filter === item.key
                    ? 'bg-bg-secondary font-medium text-fg'
                    : 'text-fg-muted hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
            {canDrag && <span className="text-xs text-fg-muted">可拖拽排序</span>}
          </div>

          {/* 批量操作条 */}
          {selected.size > 0 && (
            <div className="anim-fade-in flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
              <span className="font-medium text-primary">已选 {selected.size} 项</span>
              <button type="button" onClick={() => batch('publish')} className="rounded px-2 py-1 transition-all duration-200 hover:bg-bg active:scale-95">
                发布
              </button>
              <button type="button" onClick={() => batch('hide')} className="rounded px-2 py-1 transition-all duration-200 hover:bg-bg active:scale-95">
                隐藏
              </button>
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) batch('move', e.target.value === 'none' ? null : e.target.value);
                  e.target.value = '';
                }}
                className="rounded border border-line bg-bg px-2 py-1"
              >
                <option value="">移动到分组…</option>
                <option value="none">未分组</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => verify([...selected])}
                disabled={verifying}
                className="rounded px-2 py-1 transition-all duration-200 hover:bg-bg active:scale-95 disabled:opacity-60"
              >
                检测
              </button>
              <button
                type="button"
                onClick={() => batch('delete')}
                className="rounded px-2 py-1 text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95"
              >
                删除
              </button>
              <button type="button" onClick={() => setSelected(new Set())} className="ml-auto rounded px-2 py-1 text-fg-muted hover:text-fg">
                取消选择
              </button>
            </div>
          )}

          {/* 列表 */}
          {loading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-20 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="anim-fade-in rounded-lg border border-dashed border-line px-6 py-16 text-center text-fg-muted">
              <Globe className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
              <p className="mt-3 text-sm">没有符合条件的友链</p>
            </div>
          ) : (
            <div className="stagger space-y-2">
              {visible.map((item) => {
                const isDragging = dragId === item.id;
                const isDropTarget = dropId === item.id && dragId !== null && dragId !== item.id;
                return (
                  <div
                    key={item.id}
                    draggable={canDrag}
                    onDragStart={() => canDrag && setDragId(item.id)}
                    onDragEnd={() => {
                      setDragId(null);
                      setDropId(null);
                    }}
                    onDragOver={(e) => {
                      if (canDrag && dragId && dragId !== item.id) {
                        e.preventDefault();
                        setDropId(item.id);
                      }
                    }}
                    onDragLeave={() => setDropId((cur) => (cur === item.id ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (canDrag) handleDrop(item);
                    }}
                    className={`group flex flex-wrap items-center gap-3 rounded-lg border bg-bg p-4 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md sm:flex-nowrap ${
                      editing?.id === item.id ? 'border-primary/60 ring-1 ring-primary/20' : 'border-line'
                    } ${isDragging ? 'scale-[0.98] opacity-40' : ''} ${
                      isDropTarget ? 'border-primary border-dashed ring-2 ring-primary/30' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(item.id)}
                      onChange={() => toggleSelect(item.id)}
                      className="h-4 w-4 shrink-0"
                      aria-label={`选择 ${item.name}`}
                    />
                    {canDrag && (
                      <span className="hidden shrink-0 cursor-grab text-fg-muted/50 transition-colors hover:text-primary active:cursor-grabbing sm:block">
                        <GripVertical className="h-4 w-4" />
                      </span>
                    )}
                    {item.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.logo} alt={item.name} className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover" />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg-secondary">
                        <Globe className="h-5 w-5 text-fg-muted" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium transition-colors duration-200 hover:text-primary"
                        >
                          {item.name}
                          <ExternalLink className="h-3 w-3 text-fg-muted" />
                        </a>
                        {item.checkState === 'INACCESSIBLE' && (
                          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] text-red-500" title={item.checkError ?? ''}>
                            访问异常
                          </span>
                        )}
                        {item.backlinkState === 'MISSING' && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-600">
                            无反链
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-fg-muted">{item.description || item.url}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs text-fg-muted">
                      <button
                        type="button"
                        onClick={() => verify([item.id])}
                        title="检测这个链接"
                        className="rounded px-1.5 py-0.5 font-mono transition-all duration-200 hover:bg-bg-secondary active:scale-90"
                      >
                        {item.checkStatusCode ?? '—'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/links/${item.id}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              status: item.status === 'PUBLISHED' ? 'HIDDEN' : 'PUBLISHED',
                            }),
                          });
                          if (res.ok) {
                            toast(item.status === 'PUBLISHED' ? '已隐藏' : '已发布');
                            load();
                          } else {
                            toast('操作失败', 'error');
                          }
                        }}
                        className={`rounded-full px-2 py-0.5 font-medium transition-all duration-200 active:scale-95 ${
                          item.status === 'PUBLISHED'
                            ? 'bg-emerald-50 text-emerald-600'
                            : 'bg-bg-secondary text-fg-muted'
                        }`}
                      >
                        {item.status === 'PUBLISHED' ? '已发布' : '已隐藏'}
                      </button>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        title="编辑"
                        onClick={() => setEditing(item)}
                        className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="删除"
                        onClick={() => setDeleteTarget(item)}
                        className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {visible.length > 0 && (
            <label className="flex items-center gap-2 px-1 text-xs text-fg-muted">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => {
                  if (allSelected) setSelected(new Set());
                  else setSelected(new Set(visible.map((item) => item.id)));
                }}
                className="h-4 w-4"
              />
              全选当前列表
            </label>
          )}
        </div>
      </div>

      <LinkImportModal
        open={importOpen}
        groups={groups}
        onClose={() => setImportOpen(false)}
        onImported={(message) => {
          toast(message);
          load();
        }}
        onError={(message) => toast(message, 'error')}
      />

      <LinkApplicationsModal
        open={appsOpen}
        groups={groups}
        onClose={() => setAppsOpen(false)}
        onChanged={(message) => {
          toast(message);
          load();
        }}
        onError={(message) => toast(message, 'error')}
      />

      <Modal
        open={!!groupModal}
        onClose={() => setGroupModal(null)}
        title={groupModal?.mode === 'edit' ? '重命名分组' : '新建分组'}
        maxWidth="max-w-sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setGroupModal(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => saveGroup(groupModal?.name ?? '')}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
            >
              <Check className="h-4 w-4" />
              保存
            </button>
          </div>
        }
      >
        <input
          value={groupModal?.name ?? ''}
          onChange={(e) => setGroupModal((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
          placeholder="分组名称，例如 博客 / 工具"
          className="w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        message={`确定删除友链「${deleteTarget?.name ?? ''}」吗？`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={removeLink}
      />

      <Modal
        open={!!deleteGroup}
        onClose={() => setDeleteGroup(null)}
        title="删除分组"
        maxWidth="max-w-sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteGroup(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => removeGroup(false)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              仅删分组
            </button>
            <button
              type="button"
              onClick={() => removeGroup(true)}
              className="inline-flex items-center gap-1.5 rounded bg-red-500 px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-red-600 active:scale-95"
            >
              <X className="h-4 w-4" />
              连友链一起删
            </button>
          </div>
        }
      >
        <p className="text-sm text-fg-muted">
          「{deleteGroup?.name}」组内共有 {deleteGroup?._count?.links ?? 0} 条友链。
          仅删分组时，组内友链会转为未分组并继续展示。
        </p>
      </Modal>
    </div>
  );
}
