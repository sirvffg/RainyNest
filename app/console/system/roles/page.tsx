'use client';

// app/console/system/roles/page.tsx — 角色管理（列表 / 创建 / 编辑 / 删除 + 权限勾选）
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Monitor,
  Package,
  Pencil,
  Plus,
  Puzzle,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';

interface PermissionInfo {
  id: string;
  name: string;
  displayName: string;
  group: string;
  /** 插件声明的权限会带上来源插件，前端按插件单独分组 */
  pluginSlug?: string | null;
  pluginName?: string | null;
}

interface RoleItem {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  builtIn: boolean;
  permissions: { permissionId: string; permission: PermissionInfo }[];
  roleTemplate?: { name: string; displayName: string; pluginSlug: string | null } | null;
  _count?: { users: number };
}

interface RoleTemplateItem {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  pluginSlug: string | null;
  permissions: { permissionId: string; permission: PermissionInfo }[];
}

/** 超级管理员：标识 administrator 或持有 * 权限，权限矩阵不可修改 */
function isSuperAdminRole(role: RoleItem | null): boolean {
  if (!role) return false;
  return role.name === 'administrator' || role.permissions.some((p) => p.permission.name === '*');
}

/** 权限名前缀 → 资源名：组内再按资源分区，避免所有条目挤在一排 */
const RESOURCE_LABELS: Record<string, string> = {
  post: '文章',
  page: '页面',
  category: '分类',
  tag: '标签',
  moment: '说说',
  gallery: '相册',
  link: '友链',
  feed: '订阅',
  comment: '评论',
  guestbook: '留言板',
  photo: '附件',
  menu: '菜单',
  emoji: '表情库',
  user: '用户',
  role: '角色',
  ban: '封禁',
  settings: '设置',
  scheduler: '定时任务',
  plugin: '插件',
  theme: '主题',
  tool: '维护工具',
  stats: '统计',
  backup: '备份',
  console: '后台访问',
};

/** 分组图标：内置组按组名取，插件组统一用 Package */
const GROUP_ICONS: Record<string, typeof Users> = {
  内容: FileText,
  用户: Users,
  系统: Settings,
  扩展: Puzzle,
  工具: Wrench,
  控制台: Monitor,
};

/** 内容组资源顺序：文章下紧跟分类标签，其余对齐后台侧栏菜单（评论 留言板 页面 说说 附件 表情库 相册 友链 订阅 菜单） */
const CONTENT_RESOURCE_ORDER = [
  'post',
  'category',
  'tag',
  'comment',
  'guestbook',
  'page',
  'moment',
  'photo',
  'emoji',
  'gallery',
  'link',
  'feed',
  'menu',
];

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function RolesPage() {
  return (
    <ToastProvider>
      <RolesContent />
    </ToastProvider>
  );
}

function RolesContent() {
  const toast = useToast();
  const [list, setList] = useState<RoleItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionInfo[]>([]);
  const [templates, setTemplates] = useState<RoleTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RoleItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RoleItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // 顶部新建按钮渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);
  const [form, setForm] = useState({
    name: '',
    displayName: '',
    description: '',
    permissionIds: [] as string[],
    templateId: '',
  });
  // 权限分组折叠状态：默认全部展开
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  function toggleGroup(key: string) {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/console/roles');
      const data = await res.json();
      setList(data.list ?? []);
      setPermissions(data.permissions ?? []);
      setTemplates(data.templates ?? []);
    } catch {
      toast('加载角色列表失败', 'error');
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // 权限分组：内置权限按 group 分；插件权限按插件单独一组
  // 组内再按资源（权限名前缀）分区，组内顺序固定为 config（插件配置）→ page（插件页面）→ 其他动作权限
  const permissionGroups = useMemo(() => {
    const groups = new Map<string, { key: string; title: string; pluginSlug: string | null; items: PermissionInfo[] }>();
    permissions.forEach((p) => {
      const key = p.pluginSlug ? `plugin:${p.pluginSlug}` : `core:${p.group}`;
      const group = groups.get(key) ?? {
        key,
        title: p.pluginSlug ? p.pluginName || p.pluginSlug : p.group,
        pluginSlug: p.pluginSlug ?? null,
        items: [],
      };
      group.items.push(p);
      groups.set(key, group);
    });
    const actionOrder = (name: string) => (name.endsWith(':config') ? 0 : name.endsWith(':page') ? 1 : 2);
    return [...groups.values()]
      .sort((a, b) => (a.pluginSlug ? 1 : 0) - (b.pluginSlug ? 1 : 0))
      .map((g) => {
        const items = [...g.items].sort(
          (x, y) => actionOrder(x.name) - actionOrder(y.name) || x.name.localeCompare(y.name)
        );
        const resources: { key: string; label: string; items: PermissionInfo[] }[] = [];
        items.forEach((p) => {
          // 插件权限已按插件成组，组内不再按前缀拆散；订阅动态是友链下的独立入口，单独成区
          const prefix = g.pluginSlug
            ? 'plugin'
            : p.name === 'link:view'
              ? 'feed'
              : p.name.split(':')[0];
          let bucket = resources.find((r) => r.key === prefix);
          if (!bucket) {
            bucket = { key: prefix, label: RESOURCE_LABELS[prefix] ?? prefix, items: [] };
            resources.push(bucket);
          }
          bucket.items.push(p);
        });
        // 内容组按后台侧栏菜单顺序排列，其余组保持权限名顺序
        if (!g.pluginSlug && g.title === '内容') {
          const rank = (key: string) => {
            const index = CONTENT_RESOURCE_ORDER.indexOf(key);
            return index === -1 ? CONTENT_RESOURCE_ORDER.length : index;
          };
          resources.sort((a, b) => rank(a.key) - rank(b.key));
        }
        return { ...g, items, resources };
      });
  }, [permissions]);

  function openCreate() {
    setEditing(null);
    setForm({ name: '', displayName: '', description: '', permissionIds: [], templateId: '' });
    setModalOpen(true);
  }

  // 选择插件注册的角色模板：自动填名称与模板权限
  function applyTemplate(templateId: string) {
    const template = templates.find((t) => t.id === templateId);
    if (!template) {
      setForm((f) => ({ ...f, templateId: '' }));
      return;
    }
    setForm((f) => ({
      ...f,
      templateId,
      name: f.name || template.name,
      displayName: f.displayName || template.displayName,
      description: f.description || template.description || '',
      permissionIds: template.permissions.map((p) => p.permissionId),
    }));
  }

  function openEdit(role: RoleItem) {
    setEditing(role);
    setForm({
      name: role.name,
      displayName: role.displayName,
      description: role.description || '',
      permissionIds: role.permissions.map((p) => p.permissionId),
      templateId: '',
    });
    setModalOpen(true);
  }

  function togglePermission(id: string) {
    setForm((f) => ({
      ...f,
      permissionIds: f.permissionIds.includes(id)
        ? f.permissionIds.filter((p) => p !== id)
        : [...f.permissionIds, id],
    }));
  }

  async function handleSave() {
    if (saving) return;
    if (!form.displayName.trim()) {
      toast('请填写角色名称', 'error');
      return;
    }
    if (!editing && !form.name.trim()) {
      toast('请填写角色标识', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(editing ? `/api/console/roles/${editing.id}` : '/api/console/roles', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editing
            ? {
                displayName: form.displayName,
                description: form.description,
                // 超级管理员的权限矩阵固定（* 全放行），其余角色（含内置的编辑/作者/访客）都允许调整
                ...(isSuperAdminRole(editing) ? {} : { permissionIds: form.permissionIds }),
              }
            : {
                name: form.name,
                displayName: form.displayName,
                description: form.description,
                permissionIds: form.permissionIds,
                ...(form.templateId ? { templateId: form.templateId } : {}),
              },
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '保存失败');
      toast(editing ? '角色已更新' : '角色已创建');
      setModalOpen(false);
      load();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : '保存失败 请检查输入', 'error');
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/console/roles/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '删除失败');
      toast('角色已删除');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : '删除失败 请稍后重试', 'error');
    }
    setDeleting(false);
  }

  return (
    <div className="space-y-6">
      {headerSlot &&
        createPortal(
          <button
            type="button"
            onClick={openCreate}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-2"
          >
            <Plus className="h-4 w-4" />
            新建角色
          </button>,
          headerSlot
        )}

      {/* 角色列表 */}
      <div className="rounded-lg border border-line bg-bg anim-fade-in-up" style={{ animationDelay: '0.05s' }}>
        {loading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-16 w-full" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <div className="px-6 py-16 text-center text-fg-muted">
            <ShieldCheck className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
            <p className="mt-3 text-sm">暂无角色</p>
          </div>
        ) : (
          <div className="divide-y divide-line stagger">
            {list.map((role) => (
              <div key={role.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 transition-colors duration-200 hover:bg-bg-secondary/60 sm:px-5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{role.displayName}</span>
                    <span className="text-xs text-fg-muted">{role.name}</span>
                    {role.builtIn && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">内置</span>
                    )}
                    {role.roleTemplate && (
                      <span className="rounded-full border border-line px-2 py-0.5 text-xs text-fg-muted">
                        模板 {role.roleTemplate.displayName}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-fg-muted">
                    {role.description || `共 ${role.permissions.length} 项权限`}
                  </p>
                </div>
                <div className="hidden items-center gap-4 text-xs text-fg-muted sm:flex">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" />
                    {role._count?.users ?? 0} 位用户
                  </span>
                  <span>{role.permissions.length} 项权限</span>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    title="编辑"
                    onClick={() => openEdit(role)}
                    className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    title={role.builtIn ? '内置角色不可删除' : '删除'}
                    disabled={role.builtIn}
                    onClick={() => setDeleteTarget(role)}
                    className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 新建/编辑模态 */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `编辑角色 ${editing.displayName}` : '新建角色'}
        maxWidth="max-w-2xl"
        bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden px-5 py-4"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? '保存中' : '保存'}
            </button>
          </div>
        }
      >
        <div className="flex min-h-0 flex-1 flex-col space-y-4">
          {!editing && templates.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">从模板创建</label>
              <select
                value={form.templateId}
                onChange={(e) => applyTemplate(e.target.value)}
                className={inputClass}
              >
                <option value="">不套用模板 手动选择权限</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName}（{t.pluginSlug || '未标注来源'} · {t.permissions.length} 项权限）
                  </option>
                ))}
              </select>
              <p className="text-xs text-fg-muted">
                模板由插件注册 选中后自动带上它声明的权限
              </p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">角色标识 *</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="如 editor"
                disabled={!!editing?.builtIn}
                className={`${inputClass} disabled:opacity-60`}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-fg-muted">角色名称 *</label>
              <input
                type="text"
                value={form.displayName}
                onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
                placeholder="展示用名称"
                className={inputClass}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">描述</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="选填"
              maxLength={200}
              className={inputClass}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-fg-muted">
                权限
                {isSuperAdminRole(editing) && (
                  <span className="ml-2 text-xs text-red-500">内置角色权限不可修改</span>
                )}
              </span>
              {!isSuperAdminRole(editing) && (
                <span className="text-xs text-fg-muted">已选 {form.permissionIds.length} 项</span>
              )}
            </div>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
              {permissionGroups.length === 0 ? (
                <p className="py-4 text-center text-xs text-fg-muted">暂无权限数据</p>
              ) : (
                permissionGroups.map((group, groupIndex) => {
                  const locked = isSuperAdminRole(editing);
                  const Icon = group.pluginSlug ? Package : GROUP_ICONS[group.title] ?? ShieldCheck;
                  const picked = group.items.filter((p) => form.permissionIds.includes(p.id)).length;
                  const open = !collapsedGroups[group.key];
                  return (
                    <section
                      key={group.key}
                      className="anim-fade-in-up overflow-hidden rounded-lg border border-line bg-bg"
                      style={{ animationDelay: `${groupIndex * 0.02}s` }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors duration-200 hover:bg-bg-secondary/60"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            {group.title}
                            {group.pluginSlug && (
                              <span className="rounded-full border border-line px-1.5 py-0.5 text-[10px] font-normal text-fg-muted">
                                由 {group.pluginSlug} 提供
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-fg-muted">
                            {picked} / {group.items.length} 项已选
                          </span>
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-fg-muted transition-transform duration-200 ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {open && (
                        <div className="space-y-3.5 border-t border-line px-3.5 pb-3.5 pt-3">
                          {group.resources.map((resource) => (
                            <div key={resource.key} className="space-y-1.5">
                              {!group.pluginSlug && (
                                <p className="text-[11px] font-medium tracking-wide text-fg-muted">
                                  {resource.label}
                                </p>
                              )}
                              <div className="grid gap-1.5 sm:grid-cols-2">
                                {resource.items.map((p) => {
                                  const selected = form.permissionIds.includes(p.id);
                                  return (
                                    <button
                                      key={p.id}
                                      type="button"
                                      disabled={locked}
                                      onClick={() => togglePermission(p.id)}
                                      className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left transition-all duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 ${
                                        selected
                                          ? 'border-primary/60 bg-primary/5'
                                          : 'border-line hover:border-fg-muted/50 hover:bg-bg-secondary/40'
                                      }`}
                                    >
                                      <span
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-all duration-200 ${
                                          selected
                                            ? 'border-primary bg-primary text-white'
                                            : 'border-line bg-bg'
                                        }`}
                                      >
                                        {selected && <Check className="h-3 w-3" strokeWidth={3} />}
                                      </span>
                                      <span className="min-w-0 flex-1">
                                        <span
                                          className={`block truncate text-xs ${
                                            selected ? 'text-fg' : 'text-fg-muted'
                                          }`}
                                        >
                                          {p.displayName || p.name}
                                        </span>
                                        <span className="block truncate text-[10px] text-fg-muted/60">
                                          {p.name}
                                        </span>
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        message={`确定删除角色「${deleteTarget?.displayName ?? ''}」吗？该操作不可恢复`}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
