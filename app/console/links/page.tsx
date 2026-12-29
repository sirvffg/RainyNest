'use client';

// app/console/links/page.tsx — 友链管理（仿 Halo 链接插件：工具条 + 分组卡片 + 徽章网格）
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import {
  Activity,
  Check,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Rss,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import LinkForm, { type LinkFormItem } from '@/components/admin/link/LinkForm';
import LinkBadge, { type LinkBadgeData } from '@/components/admin/link/LinkBadge';
import LinkOwnerDialog from '@/components/admin/link/LinkOwnerDialog';
import SortDialog from '@/components/admin/link/SortDialog';
import LinkImportModal from '@/components/admin/link/LinkImportModal';
import DropdownMenu from '@/components/admin/DropdownMenu';

interface LinkRow extends LinkBadgeData {
  groupId: string | null;
  order: number;
  checkedAt: string | null;
  rssUrl: string | null;
}

interface GroupRow {
  id: string;
  name: string;
  order: number;
  links?: LinkRow[];
}

type StatusFilter = 'all' | 'error' | 'backlink';

const STATUS_FILTERS: { key: StatusFilter; label: string; short: string }[] = [
  { key: 'all', label: '全部', short: '全部' },
  { key: 'error', label: '访问异常', short: '异常' },
  { key: 'backlink', label: '无正常反链', short: '无反链' },
];

/** 未分组卡片的固定 key */
const UNGROUPED = 'ungrouped';

export default function LinksPage() {
  return (
    <ToastProvider>
      <LinksContent />
    </ToastProvider>
  );
}

function LinksContent() {
  const toast = useToast();
  const router = useRouter();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [pendingCount, setPendingCount] = useState(0);

  // 编辑 / 排序 / 批量选择 / 删除 等交互态
  const [editor, setEditor] = useState<{ link: LinkRow | null; groupId: string | null } | null>(null);
  const [sorting, setSorting] = useState<{ type: 'groups' } | { type: 'links'; groupKey: string } | null>(null);
  // 分组内拖动卡片排序
  const [drag, setDrag] = useState<{ groupKey: string; id: string } | null>(null);
  const [selectKey, setSelectKey] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<LinkRow | null>(null);
  // 关联账号弹窗：未关联的友链点击「未关联」后打开
  const [ownerTarget, setOwnerTarget] = useState<LinkRow | null>(null);
  // 已关联账号点击用户名：查看用户 / 换绑
  const [ownerMenu, setOwnerMenu] = useState<LinkRow | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<GroupRow | null>(null);
  const [groupModal, setGroupModal] = useState<{ mode: 'create' | 'edit'; id?: string; name: string } | null>(
    null
  );
  const [importOpen, setImportOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  // 「跳转到前台」渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);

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

  // 兼容旧入口：带 ?tab=applications 直接跳到独立的申请审核页
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'applications') {
      window.location.replace('/console/links/applications');
    }
  }, []);

  const groupIds = useMemo(() => new Set(groups.map((group) => group.id)), [groups]);

  const matchesFilter = useCallback(
    (link: LinkRow) => {
      if (filter === 'error') return link.checkState === 'INACCESSIBLE';
      if (filter === 'backlink') return link.backlinkScanUrl !== null && link.backlinkState !== 'FOUND';
      return true;
    },
    [filter]
  );

  /** 分组卡片数据：真实分组 + 未分组，并按状态筛选裁剪 */
  const sections = useMemo(() => {
    const list: { key: string; name: string; group: GroupRow | null; links: LinkRow[] }[] = groups.map(
      (group) => ({
        key: group.id,
        name: group.name,
        group,
        links: links.filter(
          (link) => link.groupId === group.id && groupIds.has(group.id) && matchesFilter(link)
        ),
      })
    );
    const ungrouped = links.filter(
      (link) => (!link.groupId || !groupIds.has(link.groupId)) && matchesFilter(link)
    );
    if (ungrouped.length > 0 || !list.length) {
      list.push({ key: UNGROUPED, name: '未分组', group: null, links: ungrouped });
    }
    return list;
  }, [groups, links, groupIds, matchesFilter]);

  const sortItems = useMemo(() => {
    if (!sorting) return [];
    if (sorting.type === 'groups') {
      return groups.map((group) => ({
        id: group.id,
        name: group.name,
        meta: `${links.filter((link) => link.groupId === group.id).length} 条`,
      }));
    }
    return links
      .filter((link) => (sorting.groupKey === UNGROUPED ? !link.groupId || !groupIds.has(link.groupId) : link.groupId === sorting.groupKey))
      .map((link) => ({ id: link.id, name: link.name, meta: link.status === 'PUBLISHED' ? undefined : '已隐藏' }));
  }, [sorting, groups, links, groupIds]);

  async function batch(action: 'publish' | 'hide' | 'delete' | 'move', groupId?: string | null) {
    const ids = [...selectedIds];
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
      setSelectedIds(new Set());
      setSelectKey(null);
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
      const summary = `检测完成：共 ${data.checked ?? 0} 条，正常 ${data.accessible} 条，异常 ${data.inaccessible} 条`;
      toast(data.backlinkSkipped ? `${summary}（本站地址是本地地址 已跳过反链）` : summary);
      // 只就地更新被检测的卡片，不刷新整页
      const patches: Partial<LinkRow>[] = Array.isArray(data.links) ? data.links : [];
      const byId = new Map(patches.map((patch) => [patch.id as string, patch]));
      if (byId.size > 0) {
        setLinks((prev) => prev.map((link) => (byId.has(link.id) ? { ...link, ...byId.get(link.id) } : link)));
      }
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
      const res = await fetch(`/api/links/groups/${deleteGroup.id}${deleteLinks ? '?deleteLinks=1' : ''}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '删除失败');
      toast(deleteLinks ? '分组与组内友链已删除' : '分组已删除，组内友链转为未分组');
      setDeleteGroup(null);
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
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 分组内拖动卡片：本地先重排，再保存该组的新顺序 */
  async function handleCardDrop(sectionKey: string, targetId: string) {
    const sourceId = drag?.id;
    setDrag(null);
    if (!sourceId || sourceId === targetId) return;

    const inGroup = (link: LinkRow) =>
      sectionKey === UNGROUPED ? !link.groupId || !groupIds.has(link.groupId) : link.groupId === sectionKey;
    const groupList = links.filter(inGroup);
    const ids = groupList.map((link) => link.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const nextIds = [...ids];
    nextIds.splice(from, 1);
    nextIds.splice(to, 0, sourceId);

    // 乐观更新：把这些卡片按新顺序填回原位置
    setLinks((prev) => {
      const positions: number[] = [];
      prev.forEach((link, index) => {
        if (inGroup(link)) positions.push(index);
      });
      const byId = new Map(prev.map((link) => [link.id, link]));
      const next = [...prev];
      positions.forEach((position, order) => {
        const link = byId.get(nextIds[order]);
        if (link) next[position] = { ...link, order };
      });
      return next;
    });

    try {
      const res = await fetch('/api/links/sort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'links', ids: nextIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '排序保存失败');
      toast('排序已保存');
    } catch (err) {
      toast((err as Error).message, 'error');
      load();
    }
  }

  return (
    <div className="space-y-4">
      {headerSlot &&
        createPortal(
          <a
            href="/links"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            跳转到前台
          </a>,
          headerSlot
        )}

      {/* 待审核提示 */}
      {pendingCount > 0 && (
        <div className="anim-fade-in flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-secondary/60 px-4 py-2.5 text-sm">
          <span>有 {pendingCount} 条待审核的友链申请</span>
          <Link
            href="/console/links/applications"
            className="text-xs font-medium text-primary transition-all duration-200 hover:underline active:scale-95"
          >
            查看并处理申请
          </Link>
        </div>
      )}

      {/* 工具条 */}
      <div className="anim-fade-in-up flex flex-col gap-3 rounded-lg border border-line bg-bg p-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGroupModal({ mode: 'create', name: '' })}
            className="shrink-0 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            新建分组
          </button>
          <button
            type="button"
            onClick={() => {
              if (groups.length < 2) {
                toast('至少需要两个分组才能调整排序', 'error');
                return;
              }
              setSorting({ type: 'groups' });
            }}
            className="shrink-0 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            调整排序
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            <Upload className="h-3.5 w-3.5" />
            批量导入
          </button>
          <Link
            href="/console/links/applications"
            className="shrink-0 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            友链申请
          </Link>
          <button
            type="button"
            onClick={() => verify()}
            disabled={verifying}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-60"
          >
            {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
            检测全部
          </button>
          <Link
            href="/console/feeds"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-2.5 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            <Rss className="h-3.5 w-3.5" />
            订阅动态
          </Link>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex shrink-0 items-center gap-1 rounded border border-line p-0.5">
            {STATUS_FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className={`shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs transition-all duration-200 active:scale-95 ${
                  filter === item.key ? 'bg-primary/10 font-medium text-primary' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <span className="hidden sm:inline">{item.label}</span>
                <span className="sm:hidden">{item.short}</span>
              </button>
            ))}
          </div>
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

      {/* 分组卡片 */}
      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="skeleton h-40 w-full" />
          ))}
        </div>
      ) : (
        <div className="stagger space-y-4">
          {sections.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line bg-bg py-12 text-center text-sm text-fg-muted">
              暂无符合条件的链接
            </div>
          ) : (
            sections.map((section) => {
              const selectMode = selectKey === section.key;
              const selectedInSection = section.links.filter((link) => selectedIds.has(link.id));
              // 「检测本组」检测整组全部友链，不随上方状态筛选收缩
              const groupLinkIds = links
                .filter((link) =>
                  section.key === UNGROUPED
                    ? !link.groupId || !groupIds.has(link.groupId)
                    : link.groupId === section.key
                )
                .map((link) => link.id);
              return (
                <section
                  key={section.key}
                  className="anim-fade-in-up overflow-hidden rounded-lg border border-line bg-bg"
                >
                  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {section.name}
                        <span className="ml-1 font-normal text-fg-muted">（{section.links.length}）</span>
                      </span>
                      {!selectMode && section.links.length > 1 && (
                        <span className="hidden text-[11px] text-fg-muted sm:inline">拖动卡片排序</span>
                      )}

                      {selectMode ? (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setSelectedIds(new Set(section.links.map((link) => link.id)))}
                            className="rounded border border-line px-2 py-1 transition-all duration-200 hover:bg-bg-secondary active:scale-95"
                          >
                            全选
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedIds(new Set())}
                            className="rounded border border-line px-2 py-1 transition-all duration-200 hover:bg-bg-secondary active:scale-95"
                          >
                            清空选择
                          </button>
                          <button
                            type="button"
                            disabled={selectedInSection.length === 0 || verifying}
                            onClick={() => verify(selectedInSection.map((link) => link.id))}
                            className="rounded border border-line px-2 py-1 transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:opacity-50"
                          >
                            检测
                          </button>
                          <DropdownMenu
                            ariaLabel="移动到分组"
                            trigger={<span>移动</span>}
                            triggerClassName="rounded border border-line px-2 py-1 text-xs transition-all duration-200 hover:bg-bg-secondary"
                            items={[
                              {
                                key: '__ungrouped',
                                label: '未分组',
                                disabled: section.key === UNGROUPED,
                                onSelect: () => batch('move', null),
                              },
                              ...groups
                                .filter((group) => group.id !== section.key)
                                .map((group) => ({
                                  key: group.id,
                                  label: group.name,
                                  onSelect: () => batch('move', group.id),
                                })),
                            ]}
                          />
                          <button
                            type="button"
                            disabled={selectedInSection.length === 0}
                            onClick={() => batch('delete')}
                            className="rounded border border-red-200 px-2 py-1 text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-50"
                          >
                            删除
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectKey(null);
                              setSelectedIds(new Set());
                            }}
                            className="rounded px-2 py-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary active:scale-95"
                          >
                            取消
                          </button>
                          {selectedInSection.length > 0 && (
                            <span className="text-fg-muted">已选 {selectedInSection.length}</span>
                          )}
                        </div>
                      ) : (
                        <DropdownMenu
                          ariaLabel="更多操作"
                          trigger={<MoreHorizontal className="h-4 w-4" />}
                          items={[
                            // 分组排序：与工具栏「调整排序」同一个对话框，可在任意分组上直接打开
                            {
                              key: 'sortGroups',
                              label: '分组排序',
                              onSelect: () => setSorting({ type: 'groups' }),
                            },
                            ...(section.links.length > 0
                              ? [
                                  {
                                    key: 'sort',
                                    label: '组内排序',
                                    onSelect: () => setSorting({ type: 'links', groupKey: section.key }),
                                  },
                                  {
                                    key: 'select',
                                    label: '批量选择',
                                    onSelect: () => {
                                      setSelectKey(section.key);
                                      setSelectedIds(new Set());
                                    },
                                  },
                                ]
                              : []),
                            ...(groupLinkIds.length > 0
                              ? [
                                  {
                                    key: 'verify',
                                    label: `检测本组（${groupLinkIds.length}）`,
                                    onSelect: () => verify(groupLinkIds),
                                  },
                                ]
                              : []),
                            ...(section.group
                              ? [
                                  {
                                    key: 'editGroup',
                                    label: '编辑分组',
                                    onSelect: () =>
                                      setGroupModal({
                                        mode: 'edit',
                                        id: section.group!.id,
                                        name: section.group!.name,
                                      }),
                                  },
                                  {
                                    key: 'deleteGroup',
                                    label: '删除分组',
                                    danger: true,
                                    onSelect: () => setDeleteGroup(section.group),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setEditor({
                          link: null,
                          groupId: section.key === UNGROUPED ? null : section.key,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新建
                    </button>
                  </header>

                  {section.links.length === 0 ? (
                    <p className="px-4 py-4 text-center text-sm text-fg-muted">此分组下暂无链接</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {section.links.map((link) => (
                        <div
                          key={link.id}
                          // 分组内拖动排序：批量选择模式下禁用，避免与勾选冲突
                          draggable={!selectMode && section.links.length > 1}
                          onDragStart={() => setDrag({ groupKey: section.key, id: link.id })}
                          onDragOver={(e) => {
                            if (drag && drag.groupKey === section.key && drag.id !== link.id) e.preventDefault();
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            void handleCardDrop(section.key, link.id);
                          }}
                          onDragEnd={() => setDrag(null)}
                          title={!selectMode && section.links.length > 1 ? '拖动卡片可调整本组顺序' : undefined}
                          className={`min-w-0 transition-opacity duration-200 ${
                            drag?.id === link.id ? 'opacity-40' : ''
                          }`}
                        >
                          <LinkBadge
                            link={link}
                            selectMode={selectMode}
                            selected={selectedIds.has(link.id)}
                            onToggle={() => toggleSelect(link.id)}
                            onEdit={() => setEditor({ link, groupId: link.groupId })}
                            onDelete={() => setDeleteTarget(link)}
                            onBindOwner={() => setOwnerTarget(link)}
                            onOwnerClick={() => setOwnerMenu(link)}
                            onVerify={() => verify([link.id])}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      )}

      {/* 已关联账号：查看用户 / 换绑 */}
      <Modal open={!!ownerMenu} onClose={() => setOwnerMenu(null)} title="归属账号" maxWidth="max-w-sm">
        <div className="space-y-3">
          <p className="text-sm">
            当前关联账号 <span className="font-medium">{ownerMenu?.owner?.username ?? '-'}</span>
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                const ownerId = ownerMenu?.owner?.id;
                setOwnerMenu(null);
                if (ownerId) router.push(`/console/system/users?user=${ownerId}`);
              }}
              className="w-full rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-[0.98]"
            >
              查看用户
            </button>
            <button
              type="button"
              onClick={() => {
                const target = ownerMenu;
                setOwnerMenu(null);
                if (target) setOwnerTarget(target);
              }}
              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-bold text-white transition-all duration-200 hover:opacity-90 active:scale-[0.98]"
            >
              换绑用户
            </button>
          </div>
        </div>
      </Modal>

      {/* 关联账号：绑定已有用户 / 用联系方式新建 */}
      <LinkOwnerDialog
        open={!!ownerTarget}
        link={ownerTarget ? { id: ownerTarget.id, name: ownerTarget.name, contact: ownerTarget.contact ?? null } : null}
        onClose={() => setOwnerTarget(null)}
        onBound={(owner) => {
          const targetId = ownerTarget?.id;
          if (targetId) {
            setLinks((prev) => prev.map((item) => (item.id === targetId ? { ...item, owner } : item)));
          }
        }}
      />

      {/* 新建 / 编辑链接 */}
      <Modal
        open={!!editor}
        onClose={() => setEditor(null)}
        title={editor?.link ? '编辑链接' : '新建链接'}
        maxWidth="max-w-xl"
      >
        <LinkForm
          key={editor?.link?.id ?? `new-${editor?.groupId ?? ''}`}
          groups={groups}
          editing={editor?.link as LinkFormItem | null}
          defaultGroupId={editor?.groupId ?? null}
          onSaved={(message) => {
            toast(message);
            setEditor(null);
            load();
          }}
          onFetched={(message) => toast(message)}
          onError={(message) => toast(message, 'error')}
        />
      </Modal>

      <SortDialog
        open={!!sorting}
        title={
          sorting?.type === 'groups'
            ? '调整分组排序'
            : `排序 · ${sections.find((section) => section.key === (sorting as { groupKey?: string })?.groupKey)?.name ?? ''}`
        }
        type={sorting?.type === 'groups' ? 'groups' : 'links'}
        items={sortItems}
        onClose={() => setSorting(null)}
        onSaved={(message) => {
          toast(message);
          load();
        }}
        onError={(message) => toast(message, 'error')}
      />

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

      {/* 新建 / 重命名分组 */}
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
        message={`确定删除友链「${deleteTarget?.name ?? ''}」吗？删除之后将无法恢复。`}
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
              仅删除分组
            </button>
            <button
              type="button"
              onClick={() => removeGroup(true)}
              className="inline-flex items-center gap-1.5 rounded bg-red-500 px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-red-600 active:scale-95"
            >
              <Trash2 className="h-4 w-4" />
              删除分组及链接
            </button>
          </div>
        }
      >
        <p className="text-sm text-fg-muted">
          「{deleteGroup?.name}」组内共有 {links.filter((link) => link.groupId === deleteGroup?.id).length} 条友链。
          仅删除分组时，组内友链会变为未分组并继续展示。
        </p>
      </Modal>

      {/* 隐藏的加载指示，避免批量操作时无反馈 */}
      {verifying && (
        <p className="flex items-center gap-2 text-xs text-fg-muted">
          <Activity className="h-3.5 w-3.5 animate-pulse text-primary" />
          正在检测链接，请稍候
        </p>
      )}
    </div>
  );
}
