'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Crown, Info, Loader2, Lock, Pencil, ShieldAlert, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import Toggle from '@/components/admin/Toggle';
import FullscreenLoading from '@/components/admin/FullscreenLoading';

interface RoleInfo {
  id: string;
  name: string;
  displayName: string;
}

interface UserItem {
  id: string;
  username: string;
  displayName: string;
  email: string;
  emailVerified?: string | null;
  phone?: string | null;
  phoneVerified?: string | null;
  status: string;
  /** 站长标识：全站唯一，接收友链申请、评论提醒等站长通知 */
  siteOwner?: boolean;
  // API 返回的是关联表行 { userId, roleId, role }（Prisma 隐式连接表无独立 id）
  roles: { userId: string; roleId: string; role: RoleInfo }[];
  createdAt?: string;
  lastLoginAt?: string | null;
}

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

function fmtDateTime(s?: string | null) {
  if (!s) return '从未登录';
  const d = new Date(s);
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function statusBadge(status: string) {
  if (status === 'ENABLED') return { text: '正常', cls: 'bg-emerald-50 text-emerald-600' };
  if (status === 'LOCKED') return { text: '已锁定', cls: 'bg-red-50 text-red-500' };
  return { text: '已禁用', cls: 'bg-bg-secondary text-fg-muted' };
}

/** 站长标签：全站仅一位，用于区分站长通知的接收人 */
function OwnerBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-600">
      <Crown className="h-3 w-3" />
      站长
    </span>
  );
}

export default function UsersPage() {
  return (
    <ToastProvider>
      <UsersContent />
    </ToastProvider>
  );
}

function UsersContent() {
  const toast = useToast();
  const [list, setList] = useState<UserItem[]>([]);
  const [allRoles, setAllRoles] = useState<RoleInfo[]>([]);
  // 只有超级管理员能看到站长开关
  const [canAssignOwner, setCanAssignOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserItem | null>(null);
  // 新建按钮渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserItem | null>(null);
  // 站长不可删除：单独弹出提示，引导先转移站长身份
  const [ownerLockTarget, setOwnerLockTarget] = useState<UserItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [detailUser, setDetailUser] = useState<UserItem | null>(null);
  const [detailTabs, setDetailTabs] = useState<{ pluginSlug: string; key: string; label: string; html: string }[]>([]);
  const [detailTab, setDetailTab] = useState('');
  // 多选与批量操作
  const [selected, setSelected] = useState<string[]>([]);
  const [batching, setBatching] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [sessions, setSessions] = useState<
    {
      id: string;
      device?: string | null;
      ip?: string | null;
      lastActiveAt: string;
      expiresAt?: string;
      /** 会话剩余有效天数（服务端计算，不足一天按一天） */
      remainingDays?: number;
      /** 登录 IP 归属地，如「中国 江苏省 苏州市 · 电信」 */
      location?: string | null;
    }[]
  >([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [form, setForm] = useState({
    username: '',
    displayName: '',
    email: '',
    phone: '',
    password: '',
    enabled: true,
    roleIds: [] as string[],
    siteOwner: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/console/users');
      const data = await res.json();
      setList(data.list ?? []);
      // 全部角色（含尚未分配给任何用户的内置角色）
      if (Array.isArray(data.roles)) setAllRoles(data.roles);
      setCanAssignOwner(Boolean(data.canAssignOwner));
      setDetailTabs(Array.isArray(data.tabs) ? data.tabs : []);
    } catch {
      toast('加载用户列表失败', 'error');
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  /** 角色选项 优先用角色表 全量兜底从用户身上收集 */
  const roleOptions = useMemo(() => {
    if (allRoles.length > 0) return allRoles;
    const map = new Map<string, RoleInfo>();
    list.forEach((u) => (u.roles ?? []).forEach((r) => map.set(r.roleId, r.role)));
    return [...map.values()];
  }, [allRoles, list]);

  // 站长标签只对超级管理员开放：当前已是站长时保留开关，便于取消
  const adminRoleId = useMemo(
    () => roleOptions.find((r) => r.name === 'administrator')?.id ?? '',
    [roleOptions]
  );
  const ownerSwitchVisible =
    canAssignOwner &&
    !!editing &&
    (!!editing.siteOwner || (!!adminRoleId && form.roleIds.includes(adminRoleId)));

  function openCreate() {
    setEditing(null);
    setForm({ username: '', displayName: '', email: '', phone: '', password: '', enabled: true, roleIds: [], siteOwner: false });
    setModalOpen(true);
  }

  function openEdit(user: UserItem) {
    setEditing(user);
    setForm({
      username: user.username,
      displayName: user.displayName,
      email: user.email ?? '',
      phone: user.phone ?? '',
      password: '',
      enabled: user.status === 'ENABLED',
      roleIds: (user.roles ?? []).map((r) => r.roleId),
      siteOwner: Boolean(user.siteOwner),
    });
    setModalOpen(true);
  }

  function toggleRole(id: string) {
    setForm((f) => {
      const isAdminRole = id === adminRoleId;
      if (f.roleIds.includes(id)) {
        return { ...f, roleIds: f.roleIds.filter((r) => r !== id) };
      }
      // 超级管理员为独占角色：选中时清空其他角色
      if (isAdminRole) {
        return { ...f, roleIds: [id] };
      }
      // 已选超级管理员时点其他角色 自动改选该角色
      const withoutAdmin = f.roleIds.filter((r) => r !== adminRoleId);
      return { ...f, roleIds: [...withoutAdmin, id] };
    });
  }

  async function handleSave() {
    if (saving) return;
    if (!editing) {
      if (!form.username.trim() || !form.email.trim() || !form.password) {
        toast('请填写用户名 邮箱与初始密码', 'error');
        return;
      }
    }
    // 站长联系方式由服务端按后台已开启通知渠道校验
    setSaving(true);
    try {
      let res: Response;
      if (editing) {
        // 用户名只在真的改过时才提交，避免输入框被浏览器自动填充后误触发改名校验
        const nextUsername = form.username.trim();
        const usernameChanged = nextUsername !== '' && nextUsername !== editing.username;
        res = await fetch(`/api/console/users/${editing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(usernameChanged ? { username: nextUsername } : {}),
            displayName: form.displayName,
            email: form.email,
            phone: form.phone.trim(),
            status: form.enabled ? 'ENABLED' : 'DISABLED',
            roleIds: form.roleIds,
            ...(form.siteOwner !== Boolean(editing.siteOwner) ? { siteOwner: form.siteOwner } : {}),
            ...(form.password ? { password: form.password } : {}),
          }),
        });
      } else {
        res = await fetch('/api/console/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: form.username,
            displayName: form.displayName || form.username,
            email: form.email,
            phone: form.phone.trim() || undefined,
            password: form.password,
            roleIds: form.roleIds,
          }),
        });
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || String(res.status));
      }
      toast(editing ? '用户已更新' : '用户已创建');
      setModalOpen(false);
      load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      toast(msg || (editing ? '更新失败 请检查输入' : '创建失败 请检查输入'), 'error');
    }
    setSaving(false);
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    if (deleteTarget.siteOwner) {
      setDeleteTarget(null);
      setOwnerLockTarget(deleteTarget);
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(`/api/console/users/${deleteTarget.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || '删除失败 请稍后重试');
      }
      toast('用户已删除');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败 请稍后重试', 'error');
    }
    setDeleting(false);
  }

  /** 删除入口：站长账号不进入删除确认，直接提示先转移站长身份 */
  function requestDelete(user: UserItem) {
    if (user.siteOwner) {
      setOwnerLockTarget(user);
      return;
    }
    setDeleteTarget(user);
  }

  // 多选：全选当前列表 / 单个切换
  const allChecked = list.length > 0 && list.every((u) => selected.includes(u.id));
  const toggleAll = () => setSelected(allChecked ? [] : list.map((u) => u.id));
  const toggleOne = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function openDetail(user: UserItem) {
    setDetailUser(user);
    setDetailTab(detailTabs[0]?.key ?? '');
    setLoadingSessions(true);
    try {
      const res = await fetch(`/api/console/users/${user.id}/sessions`);
      const d = await res.json();
      const list = Array.isArray(d?.list) ? d.list : [];
      setSessions(list);
    } catch {
      setSessions([]);
    }
    setLoadingSessions(false);
  }

  async function runBatch(action: 'delete' | 'enable' | 'disable') {
    if (batching || selected.length === 0) return;
    setBatching(true);
    try {
      const res = await fetch('/api/console/users/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ids: selected }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '操作失败');
      const changed = Number(data?.affected ?? 0);
      const skipped = Number(data?.skipped ?? 0);
      if (action === 'delete') {
        toast(`已删除 ${changed} 个用户`);
      } else if (changed === 0) {
        toast(skipped > 0 ? `所选的 ${skipped} 个用户${action === 'enable' ? '已是启用状态' : '已是禁用状态'}` : '没有需要变更的用户');
      } else if (skipped > 0) {
        toast(`已${action === 'enable' ? '启用' : '禁用'} ${changed} 个用户，${skipped} 个状态无需变更`);
      } else {
        toast(`已${action === 'enable' ? '启用' : '禁用'} ${changed} 个用户`);
      }
      setSelected([]);
      setBatchDeleteOpen(false);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '批量操作失败', 'error');
    }
    setBatching(false);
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
            <UserPlus className="h-4 w-4" />
            新建用户
          </button>,
          headerSlot
        )}

      {/* 用户列表 */}
      <div className="overflow-hidden rounded-lg border border-line bg-bg anim-fade-in-up" style={{ animationDelay: '0.05s' }}>
        {loading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-16 w-full" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <div className="px-6 py-16 text-center text-fg-muted">
            <Users className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
            <p className="mt-3 text-sm">暂无用户</p>
          </div>
        ) : (
          <>
            {/* 批量操作条 */}
            {selected.length > 0 && (
              <div className="anim-fade-in flex flex-col gap-2 border-b border-line bg-bg-secondary/60 px-4 py-2.5 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:px-5">
                <span className="text-fg-muted">已选 {selected.length} 个用户</span>
                <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                  <button
                    type="button"
                    disabled={batching}
                    onClick={() => runBatch('enable')}
                    className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                  >
                    批量启用
                  </button>
                  <button
                    type="button"
                    disabled={batching}
                    onClick={() => runBatch('disable')}
                    className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-60"
                  >
                    批量禁用
                  </button>
                  <button
                    type="button"
                    disabled={batching}
                    onClick={() => setBatchDeleteOpen(true)}
                    className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
                  >
                    批量删除
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelected([])}
                    className="rounded px-3 py-1.5 text-xs text-fg-muted transition-colors duration-200 hover:text-fg"
                  >
                    取消选择
                  </button>
                </div>
              </div>
            )}

            {/* 桌面端表格 */}
            <div className="hidden md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line bg-bg-secondary text-left text-xs text-fg-muted">
                    <th className="w-12 px-4 py-2.5 align-middle">
                      <span className="flex h-full items-center justify-center">
                        <input
                          type="checkbox"
                          checked={allChecked}
                          onChange={toggleAll}
                          aria-label="全选用户"
                          className="h-3.5 w-3.5 cursor-pointer accent-primary"
                        />
                      </span>
                    </th>
                    <th className="px-4 py-2.5 font-medium">用户</th>
                    <th className="px-4 py-2.5 font-medium">邮箱</th>
                    <th className="px-4 py-2.5 font-medium">手机号</th>
                    <th className="px-4 py-2.5 font-medium">角色</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium">最后登录</th>
                    <th className="px-4 py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="stagger divide-y divide-line">
                  {list.map((user) => {
                    const badge = statusBadge(user.status);
                    const checked = selected.includes(user.id);
                    return (
                      <tr
                        key={user.id}
                        className={`transition-colors duration-200 hover:bg-bg-secondary/60 ${checked ? 'bg-primary/[0.04]' : ''}`}
                      >
                        <td className="px-4 py-3 align-middle">
                          <span className="flex h-full items-center justify-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleOne(user.id)}
                              aria-label={`选择 ${user.username}`}
                              className="h-3.5 w-3.5 cursor-pointer accent-primary"
                            />
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                              {(user.displayName || user.username || '?').slice(0, 1).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate font-medium">{user.displayName || user.username}</p>
                                {user.siteOwner && <OwnerBadge />}
                              </div>
                              <p className="truncate text-xs text-fg-muted">@{user.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="max-w-[220px] px-4 py-3 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 ${user.email && !user.emailVerified ? 'text-red-500' : 'text-fg-muted'}`}
                            title={user.emailVerified ? '邮箱已验证' : '邮箱未验证'}
                          >
                            <span className="truncate">{user.email || '-'}</span>
                            {user.email ? (
                              user.emailVerified ? (
                                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-500" />
                              ) : (
                                <ShieldAlert className="h-3 w-3 shrink-0 text-red-500" />
                              )
                            ) : null}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {user.phone ? (
                            <span
                              className={`inline-flex items-center gap-1 ${user.phoneVerified ? 'text-fg-muted' : 'text-red-500'}`}
                              title={user.phoneVerified ? '手机号已验证' : '手机号未验证'}
                            >
                              {user.phone}
                              {user.phoneVerified ? (
                                <ShieldCheck className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <ShieldAlert className="h-3 w-3 text-red-500" />
                              )}
                            </span>
                          ) : (
                            <span className="text-fg-muted">-</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(user.roles ?? []).length === 0 ? (
                              <span className="text-xs text-fg-muted/60">无角色</span>
                            ) : (
                              (user.roles ?? []).map((r) => (
                                <span
                                  key={r.roleId}
                                  className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  {r.role.displayName || r.role.name}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.text}</span>
                        </td>
                        <td className="px-4 py-3 text-xs text-fg-muted">{fmtDateTime(user.lastLoginAt)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-0.5">
                            <button
                              type="button"
                              title="详情"
                              onClick={() => openDetail(user)}
                              className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                            >
                              <Info className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="编辑"
                              onClick={() => openEdit(user)}
                              className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="删除"
                              onClick={() => requestDelete(user)}
                              className="rounded p-2 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 移动端卡片 */}
          <div className="divide-y divide-line stagger md:hidden">
            {list.map((user) => {
              const badge = statusBadge(user.status);
              const checked = selected.includes(user.id);
              return (
                <div
                  key={user.id}
                  className={`px-4 py-3.5 transition-colors duration-200 sm:px-5 ${checked ? 'bg-primary/[0.04]' : ''}`}
                >
                  {/* 主信息：多选框 头像 名称 状态 */}
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOne(user.id)}
                      aria-label={`选择 ${user.username}`}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    />
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                      {(user.displayName || user.username || '?').slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="truncate font-medium">{user.displayName || user.username}</span>
                        <span className="truncate text-xs text-fg-muted">@{user.username}</span>
                        {user.siteOwner && <OwnerBadge />}
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.text}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-fg-muted">
                        {user.email || '-'}
                        {user.phone ? ` · ${user.phone}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* 元信息：角色 最后登录 手机端完整展示 */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-fg-muted">
                    {(user.roles ?? []).length === 0 ? (
                      <span className="text-fg-muted/60">无角色</span>
                    ) : (
                      (user.roles ?? []).map((r) => (
                        <span key={r.roleId} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                          <ShieldCheck className="h-3 w-3" />
                          {r.role.displayName || r.role.name}
                        </span>
                      ))
                    )}
                    <span className="inline-flex items-center gap-1">
                      <Lock className="h-3 w-3" />
                      最后登录 {fmtDateTime(user.lastLoginAt)}
                    </span>
                  </div>

                  {/* 操作区：文字按钮 触控目标更大 */}
                  <div className="mt-3 flex items-center gap-2 border-t border-line pt-2.5">
                    <button
                      type="button"
                      onClick={() => openDetail(user)}
                      className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                    >
                      <Info className="h-3.5 w-3.5" />
                      详情
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(user)}
                      className="inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDelete(user)}
                      className="ml-auto inline-flex items-center gap-1 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-red-300 hover:bg-red-50 hover:text-red-500 active:scale-95"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          </>
        )}
      </div>

      {/* 用户详情：插件 userDetailTab + 登录设备 */}
      <Modal
        open={!!detailUser}
        onClose={() => setDetailUser(null)}
        title={`用户详情 · ${detailUser?.displayName || detailUser?.username || ''}`}
        maxWidth="max-w-2xl"
      >
        {detailUser && (
          <div className="space-y-4">
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p><span className="text-fg-muted">用户名：</span>{detailUser.username}</p>
              <p>
                <span className="text-fg-muted">邮箱：</span>
                {detailUser.email ? (
                  <span className={detailUser.emailVerified ? '' : 'text-red-500'}>
                    {detailUser.email}
                    {detailUser.emailVerified ? ' 已验证' : ' 未验证'}
                  </span>
                ) : (
                  '-'
                )}
              </p>
              <p>
                <span className="text-fg-muted">手机号：</span>
                {detailUser.phone ? (
                  <span className={detailUser.phoneVerified ? '' : 'text-red-500'}>
                    {detailUser.phone}
                    {detailUser.phoneVerified ? ' 已验证' : ' 未验证'}
                  </span>
                ) : (
                  '-'
                )}
              </p>
              <p><span className="text-fg-muted">状态：</span>{statusBadge(detailUser.status).text}</p>
              <p>
                <span className="text-fg-muted">站长：</span>
                {detailUser.siteOwner ? '是' : '否'}
              </p>
              <p><span className="text-fg-muted">最后登录：</span>{fmtDateTime(detailUser.lastLoginAt)}</p>
            </div>

            {detailTabs.length > 0 && (
              <div>
                <div className="mb-2 flex flex-wrap gap-1 border-b border-line pb-2">
                  {detailTabs.map((t) => (
                    <button
                      key={`${t.pluginSlug}:${t.key}`}
                      type="button"
                      onClick={() => setDetailTab(t.key)}
                      className={`rounded px-3 py-1.5 text-sm transition-colors ${
                        (detailTab || detailTabs[0]?.key) === t.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div
                  className="text-sm"
                  dangerouslySetInnerHTML={{
                    __html: (detailTabs.find((t) => t.key === detailTab) ?? detailTabs[0])?.html ?? '',
                  }}
                />
              </div>
            )}

            <div>
              <p className="mb-2 text-sm font-medium">登录设备</p>
              {loadingSessions ? (
                <p className="text-xs text-fg-muted"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" />加载中…</p>
              ) : sessions.length === 0 ? (
                <p className="text-xs text-fg-muted">暂无活跃会话</p>
              ) : (
                <ul className="space-y-1.5">
                  {sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2 text-xs">
                      <span>
                        {s.device || '未知设备'} · {s.ip || '-'}
                        {s.location && <span className="text-fg-muted"> · {s.location}</span>}
                      </span>
                      <span className="text-fg-muted">
                        {fmtDateTime(s.lastActiveAt)}
                        {typeof s.remainingDays === 'number' && ` · 剩余 ${s.remainingDays} 天`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* 新建/编辑模态 */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `编辑用户 @${editing.username}` : '新建用户'}
        maxWidth="max-w-md"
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
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">用户名 *</label>
            <input
              type="text"
              value={form.username}
              onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
              placeholder="登录用用户名 3-20 位 支持中文"
              autoComplete="off"
              className={inputClass}
            />
            {editing && (
              <p className="text-xs leading-relaxed text-fg-muted">
                修改后旧用户名会被保留 其他人无法再注册
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">显示名称</label>
            <input
              type="text"
              value={form.displayName}
              onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
              placeholder="展示用的昵称"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">邮箱 *</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              placeholder="user@example.com"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">手机号</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder="选填 用于接收短信通知"
              className={inputClass}
            />
            <p className="text-xs text-fg-muted">管理员填写后视为已验证 留空表示解绑</p>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">{editing ? '重置密码' : '初始密码 *'}</label>
            <input
              type="password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              placeholder={editing ? '留空则不修改密码' : '至少 6 位'}
              autoComplete="new-password"
              className={inputClass}
            />
          </div>

          {editing && (
            <label className="flex cursor-pointer items-center justify-between rounded border border-line px-3.5 py-2.5 transition-all duration-200 hover:border-primary/40">
              <span className="text-sm">账号状态<span className="ml-1.5 text-xs text-fg-muted">禁用后无法登录</span></span>
              <Toggle
                checked={form.enabled}
                onChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
                label="账号启用状态"
              />
            </label>
          )}

          {ownerSwitchVisible && (
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded border border-line px-3.5 py-2.5 transition-all duration-200 hover:border-amber-300">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm">
                  <Crown className="h-3.5 w-3.5 text-amber-500" />
                  站长
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-fg-muted">
                  全站仅一位 接收友链申请 评论提醒等站长通知 需配置后台已开启通知渠道对应的邮箱或手机号 开启后原站长自动取消
                </span>
              </span>
              <Toggle
                checked={form.siteOwner}
                onChange={(v) => setForm((f) => ({ ...f, siteOwner: v }))}
                label="站长"
              />
            </label>
          )}

          <div className="space-y-2">
            <span className="text-sm text-fg-muted">角色</span>
            {roleOptions.length === 0 ? (
              <p className="rounded border border-dashed border-line px-4 py-3 text-center text-xs text-fg-muted">
                暂无可用角色 系统角色会随用户数据出现
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {roleOptions.map((r) => {
                  const selected = form.roleIds.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => toggleRole(r.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
                        selected ? 'border-primary bg-primary/10 text-primary' : 'border-line text-fg-muted hover:border-fg-muted hover:text-fg'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {r.displayName || r.name}
                    </button>
                  );
                })}
              </div>
            )}
            <p className="text-xs leading-relaxed text-fg-muted">
              普通角色可多选 超级管理员为独占角色 选中后会自动取消其他角色
            </p>
          </div>
        </div>
      </Modal>

      {/* 站长不可删除：提示先转移站长身份 */}
      <Modal
        open={!!ownerLockTarget}
        onClose={() => setOwnerLockTarget(null)}
        title="无法删除站长"
        maxWidth="max-w-sm"
        footer={
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setOwnerLockTarget(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              知道了
            </button>
          </div>
        }
      >
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </span>
          <p className="text-sm leading-relaxed text-fg-muted">
            「{ownerLockTarget?.displayName || ownerLockTarget?.username || ''}」是当前站长 不能删除
            请先编辑另一位超级管理员并开启站长标签 站长身份转移后即可删除该账号
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        message={`确定删除用户「${deleteTarget?.displayName || (deleteTarget?.username ?? '')}」吗？该操作不可恢复`}
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      <ConfirmDialog
        open={batchDeleteOpen}
        message={`确定删除选中的 ${selected.length} 个用户吗？该操作不可恢复`}
        loading={batching}
        onCancel={() => setBatchDeleteOpen(false)}
        onConfirm={() => runBatch('delete')}
      />

      {/* 改用户名期间全屏等待，避免误操作 */}
      <FullscreenLoading
        show={saving && !!editing && form.username.trim() !== editing.username}
        text="正在更新用户名…"
      />
    </div>
  );
}
