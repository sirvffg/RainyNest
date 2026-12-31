'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Crown,
  Eye,
  FileText,
  History,
  Info,
  KeyRound,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Monitor,
  Pencil,
  Power,
  Search,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import Toggle from '@/components/admin/Toggle';
import FullscreenLoading from '@/components/admin/FullscreenLoading';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';
import { ProviderIcon } from '@/app/console/users/auth-providers/icons';
import type { ProviderKey } from '@/app/console/users/auth-providers/meta';

interface RoleInfo {
  id: string;
  name: string;
  displayName: string;
}

interface UserItem {
  id: string;
  username: string;
  displayName: string;
  /** 邮件通知关闭时可未绑定 接口会返回 null */
  email: string | null;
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
  /** 封禁状态：非空表示封禁中（与 status 的禁用相互独立） */
  bannedAt?: string | null;
  banReason?: string | null;
  /** 封禁到期时间：为空表示永久封禁 */
  banExpiresAt?: string | null;
  lastLoginIp?: string | null;
}

/** 后台用户详情：一次请求返回资料 / 绑定身份 / 登录安全 / 登录设备 */
interface DetailIdentity {
  id: string;
  provider: string;
  kind: 'password' | 'email' | 'phone' | 'ldap' | 'social' | 'oauth2' | 'plugin';
  label: string;
  identifier: string;
  boundAt: string;
  lastUsedAt?: string | null;
  displayName?: string | null;
  avatar?: string | null;
  /** 授权地址（OAuth2 / LDAP 才有） */
  authUrl?: string | null;
  /** 原始资料快照 JSON，弹窗里完整展示 */
  rawProfile?: string | null;
  /** 平台图标键，与认证方式图标表对应，自定义 / 插件为空 */
  iconKey?: string | null;
}

interface DetailSession {
  id: string;
  device?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  loginMethod?: string | null;
  lastActiveAt: string;
  expiresAt?: string;
  createdAt?: string;
  remainingDays?: number;
  location?: string | null;
  current?: boolean;
}

/** 登录记录：来自访问库 LoginLog（含失败），与「登录设备」的活跃会话区分开 */
interface DetailLoginLog {
  id: string;
  username: string;
  method: string | null;
  ip: string | null;
  ipLocation: string | null;
  userAgent: string | null;
  success: boolean;
  reason: string | null;
  createdAt: string;
}

/** 访问记录：来自访问库 PageView 中该账号的页面访问 */
interface DetailVisitLog {
  id: string;
  path: string;
  ip: string | null;
  location: string | null;
  userAgent: string | null;
  referer: string | null;
  status: number | null;
  createdAt: string;
}

interface DetailData {  user: {
    id: string;
    username: string;
    displayName: string;
    email: string | null;
    emailVerified: string | null;
    phone: string | null;
    phoneVerified: string | null;
    avatar: string | null;
    bio: string | null;
    description: string | null;
    status: string;
    siteOwner: boolean;
    loginFailCount: number;
    lockedUntil: string | null;
    createdAt: string;
    updatedAt: string;
    lastLoginAt: string | null;
    lastLoginIp: string | null;
    roles: { roleId: string; role: { id: string; name: string; displayName: string; description?: string | null } }[];
  };
  stats: { posts: number; pages: number; comments: number; moments: number; links: number; attachments: number };
  identities: DetailIdentity[];
  passkeys: {
    id: string;
    name: string | null;
    deviceType: string | null;
    backedUp: boolean;
    transports?: string | null;
    createdAt: string;
    lastUsedAt: string | null;
  }[];
  authenticators: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  usernameHistory: { username: string; changedAt: string }[];
  sessions: DetailSession[];
  lastLoginLocation: string | null;
}

const DETAIL_TABS = [
  { key: 'overview', label: '概览', icon: Info },
  { key: 'bindings', label: '账号绑定', icon: Link2 },
  { key: 'security', label: '登录安全', icon: ShieldCheck },
  { key: 'devices', label: '登录设备', icon: Monitor },
  { key: 'logins', label: '用户登录记录', icon: LogIn },
  { key: 'visits', label: '访问记录', icon: Eye },
  { key: 'content', label: '内容', icon: FileText },
  { key: 'history', label: '用户名历史', icon: History },
] as const;

/** 详情「内容」分块：与用户统计字段一一对应，各自分页 */
const CONTENT_TABS = [
  { key: 'posts', label: '文章', stat: 'posts' },
  { key: 'pages', label: '页面', stat: 'pages' },
  { key: 'comments', label: '评论', stat: 'comments' },
  { key: 'moments', label: '说说', stat: 'moments' },
  { key: 'links', label: '友链', stat: 'links' },
  { key: 'attachments', label: '附件', stat: 'attachments' },
] as const;

interface UserContentItem {
  id: string;
  title: string;
  excerpt: string | null;
  status: string;
  createdAt: string;
  meta: string | null;
  url: string | null;
}

/** 内容状态徽标：文章 / 评论 / 附件共用 */
function contentStatusMeta(status: string): { text: string; cls: string } {
  const map: Record<string, { text: string; cls: string }> = {
    PUBLISHED: { text: '已发布', cls: 'bg-emerald-50 text-emerald-600' },
    APPROVED: { text: '已通过', cls: 'bg-emerald-50 text-emerald-600' },
    active: { text: '正常', cls: 'bg-emerald-50 text-emerald-600' },
    DRAFT: { text: '草稿', cls: 'bg-bg-secondary text-fg-muted' },
    SCHEDULED: { text: '定时', cls: 'bg-primary/10 text-primary' },
    PENDING: { text: '待审核', cls: 'bg-amber-50 text-amber-600' },
    PENDING_REVIEW: { text: '待审核', cls: 'bg-amber-50 text-amber-600' },
    REJECTED: { text: '已驳回', cls: 'bg-red-50 text-red-500' },
    trashed: { text: '回收站', cls: 'bg-red-50 text-red-500' },
    delete_failed: { text: '删除失败', cls: 'bg-red-50 text-red-500' },
  };
  return map[status] || { text: status, cls: 'bg-bg-secondary text-fg-muted' };
}

/** 绑定身份分类文案 */
const IDENTITY_KIND_LABELS: Record<DetailIdentity['kind'], string> = {
  password: '密码',
  email: '邮箱',
  phone: '手机',
  ldap: 'LDAP',
  social: '第三方',
  oauth2: 'OAuth2',
  plugin: '插件',
};

/** 登录方式编码 → 展示文案（与个人中心保持一致） */
const LOGIN_METHOD_LABELS: Record<string, string> = {
  password: '密码登录',
  credentials: '密码登录',
  ldap: 'LDAP 登录',
  'email-code': '邮箱验证码',
  'sms-code': '短信验证码',
  authenticator: '验证器',
  passkey: '通行密钥',
  github: 'GitHub',
  google: 'Google',
  wechat: '微信',
  oauth2: 'OAuth2',
  'wechat-mp': '微信公众号',
  wecom: '企业微信',
  'wecom-third': '企业微信第三方',
  qq: 'QQ',
  dingtalk: '钉钉',
  feishu: '飞书',
  baidu: '百度',
  weibo: '微博',
  aliyun: '阿里云',
};

const LOGIN_METHOD_2FA: Record<string, string> = {
  authenticator: '验证器',
  email: '邮箱验证码',
  sms: '短信验证码',
};

function formatLoginMethod(method?: string | null) {
  if (!method) return '未知方式';
  const [base, second] = method.split('+');
  const label = LOGIN_METHOD_LABELS[base] || base;
  return second && LOGIN_METHOD_2FA[second] ? `${label} + ${LOGIN_METHOD_2FA[second]}` : label;
}

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

function fmtDateTime(s?: string | null) {
  if (!s) return '从未登录';
  const d = new Date(s);
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** 详情里的时间统一展示，缺失时显示占位符 */
function fmtDate(s?: string | null) {
  if (!s) return '—';
  const d = new Date(s);
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** 资料快照格式化：能解析就缩进输出，否则原样展示 */
function prettyJson(raw?: string | null) {
  if (!raw) return '无';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** 详情信息行：左标签右内容 */
function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line/60 py-2 last:border-0">
      <span className="shrink-0 text-xs text-fg-muted">{label}</span>
      <span className="min-w-0 break-all text-right text-sm">{children}</span>
    </div>
  );
}

function statusBadge(status: string) {
  if (status === 'ENABLED') return { text: '正常', cls: 'bg-emerald-50 text-emerald-600' };
  if (status === 'LOCKED') return { text: '已锁定', cls: 'bg-red-50 text-red-500' };
  return { text: '已禁用', cls: 'bg-bg-secondary text-fg-muted' };
}

export default function UsersPage() {  return (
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
  // 当前登录者是否站长：站长可封禁超级管理员，其他管理员不行
  const [viewerSiteOwner, setViewerSiteOwner] = useState(false);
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
  // 封禁：弹窗填写原因，可选同时封禁最近登录 IP
  const [banTarget, setBanTarget] = useState<UserItem | null>(null);
  const [banReason, setBanReason] = useState('');
  // 默认不连带封 IP：最近登录 IP 可能是 NAT / 反代出口，一封会误伤大量无关访客
  const [banAlsoIp, setBanAlsoIp] = useState(false);
  // 该账号关联的多个 IP：可勾选要一起封禁的
  const [banIpOptions, setBanIpOptions] = useState<{ ip: string; lastSeenAt: string; banned: boolean }[]>([]);
  const [banIps, setBanIps] = useState<string[]>([]);
  const [banIpLoading, setBanIpLoading] = useState(false);
  // 详情里启用 / 禁用账号
  const [statusToggling, setStatusToggling] = useState(false);
  // 封禁天数：0 表示永久
  const [banDays, setBanDays] = useState(0);
  const [banning, setBanning] = useState(false);
  // 解封账号后若 IP 仍封禁，提示是否一起解封
  const [ipUnbanPrompt, setIpUnbanPrompt] = useState<{ ip: string } | null>(null);
  const [detailUser, setDetailUser] = useState<UserItem | null>(null);
  const [detailTabs, setDetailTabs] = useState<{ pluginSlug: string; key: string; label: string; html: string }[]>([]);
  const [detailTab, setDetailTab] = useState('overview');
  // 内容分块：系统六类 + 插件声明的分块（插件分块 key 形如 `插件slug:分块key`），各自分页
  const [contentType, setContentType] = useState('posts');
  const [pluginSections, setPluginSections] = useState<{ key: string; label: string; total: number }[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(false);
  const [contentPage, setContentPage] = useState(1);
  const [contentData, setContentData] = useState<{
    total: number;
    page: number;
    size: number;
    items: UserContentItem[];
  } | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  // 访问记录分页：全量历史，按页拉取
  const [visitsPage, setVisitsPage] = useState(1);
  const [visitsData, setVisitsData] = useState<{
    total: number;
    page: number;
    size: number;
    items: DetailVisitLog[];
  } | null>(null);
  const [visitsLoading, setVisitsLoading] = useState(false);
  // 登录记录分页：同样点开分页时才加载
  const [loginsPage, setLoginsPage] = useState(1);
  const [loginsData, setLoginsData] = useState<{
    total: number;
    page: number;
    size: number;
    items: DetailLoginLog[];
  } | null>(null);
  const [loginsLoading, setLoginsLoading] = useState(false);
  // 账号绑定：点某条身份弹出它的完整资料快照
  const [identityDetail, setIdentityDetail] = useState<DetailIdentity | null>(null);
  const [detailData, setDetailData] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  // 详情页签栏：鼠标拖动 / 滚轮横向滑动
  const detailTabBarRef = useRef<HTMLDivElement | null>(null);
  const detailTabDragRef = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressTabClickRef = useRef(false);

  // 内容分块栏：分块多时同样支持拖动 / 滚轮横向滑动（不显示滚动条）
  const contentTabBarRef = useRef<HTMLDivElement | null>(null);
  const contentTabDragRef = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressContentClickRef = useRef(false);

  useEffect(() => {
    const el = contentTabBarRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      el.scrollLeft += delta;
      event.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [detailTab]);

  useEffect(() => {
    const el = detailTabBarRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      el.scrollLeft += delta;
      event.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [detailData]);
  // 退登设备：'__all__' 表示全部下线
  const [revoking, setRevoking] = useState('');
  const [revokeAllOpen, setRevokeAllOpen] = useState(false);
  // 多选与批量操作
  const [selected, setSelected] = useState<string[]>([]);
  const [batching, setBatching] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  // 是否有权退登设备 / 修改用户
  const [canUpdate, setCanUpdate] = useState(false);
  // 通知通道状态：决定邮箱 / 手机号是否必填（由后台通知设置决定）
  const [channels, setChannels] = useState({ mail: false, sms: false });
  // 列表检索：用户名 / 昵称 / 邮箱 / 手机号
  const [keyword, setKeyword] = useState('');
  // 时间排序：asc 最早在前（默认） desc 最新在前
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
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
      setViewerSiteOwner(Boolean(data.viewerSiteOwner));
      setCanUpdate(Boolean(data.canUpdate));
      // 通知通道状态：邮件通道开启时邮箱必填 短信通道开启时手机号必填
      setChannels({ mail: Boolean(data.channels?.mail), sms: Boolean(data.channels?.sms) });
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
  // 站长账号不可禁用：状态开关锁定 需先转移站长身份
  const statusLocked = Boolean(editing?.siteOwner);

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
      // 邮箱 / 手机号是否必填跟随后台通知通道
      const missing: string[] = [];
      if (!form.username.trim()) missing.push('用户名');
      if (channels.mail && !form.email.trim()) missing.push('邮箱');
      if (channels.sms && !form.phone.trim()) missing.push('手机号');
      if (!form.password) missing.push('密码');
      if (missing.length > 0) {
        toast(`请填写${missing.join(' ')}`, 'error');
        return;
      }
    }
    // 手机号与后端同规则：允许 +86 前缀与空格 / 短横线，其余必须是 11 位大陆手机号
    const phoneDigits = form.phone.replace(/[\s-]/g, '').replace(/^\+?86/, '');
    if (phoneDigits && !/^1[3-9]\d{9}$/.test(phoneDigits)) {
      toast('手机号格式不正确 请填写 11 位大陆手机号', 'error');
      return;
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

  /** 打开封禁弹窗：先取该账号关联的 IP 列表，供勾选 */
  async function openBanDialog(user: UserItem) {
    setBanTarget(user);
    setBanReason('');
    setBanAlsoIp(false);
    setBanDays(0);
    setBanIpOptions([]);
    setBanIps([]);
    setBanIpLoading(true);
    try {
      const res = await fetch(`/api/console/bans?userIps=${encodeURIComponent(user.id)}`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        ips?: { ip: string; lastSeenAt: string; banned: boolean }[];
      };
      const ips = Array.isArray(data.ips) ? data.ips : [];
      setBanIpOptions(ips);
      // 默认勾选最近登录的 IP
      if (ips.length) setBanIps([ips[0].ip]);
    } catch {
      setBanIpOptions([]);
    }
    setBanIpLoading(false);
  }

  /** 提交封禁：账号必封，IP 按勾选一并封禁，封禁原因选填 */
  async function handleBan() {
    if (!banTarget || banning) return;
    setBanning(true);
    try {
      const res = await fetch('/api/console/bans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ban-user',
          userId: banTarget.id,
          reason: banReason.trim(),
          alsoIp: banAlsoIp,
          ips: banAlsoIp ? banIps : [],
          durationDays: banDays,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        ipBanned?: boolean;
        ips?: string[];
      };
      if (!res.ok) throw new Error(data.error || '封禁失败');
      const count = data.ips?.length ?? 0;
      toast(count > 1 ? `账号与 ${count} 个 IP 已封禁` : count === 1 ? '账号与该 IP 已封禁' : '账号已封禁');
      // 详情页可能还开着：同步封禁状态，按钮直接变「解封」
      const bannedAtIso = new Date().toISOString();
      setDetailUser((prev) =>
        prev && prev.id === banTarget.id
          ? { ...prev, bannedAt: bannedAtIso, banReason: banReason.trim() || null }
          : prev
      );
      setBanTarget(null);
      setBanReason('');
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '封禁失败', 'error');
    }
    setBanning(false);
  }

  /** 站长不可被封禁；超级管理员只能由站长封禁（服务端同样会拒绝，这里只做交互提示） */
  const isBanProtected = (user: UserItem) =>
    Boolean(user.siteOwner) ||
    ((user.roles ?? []).some((r) => r.role?.name === 'administrator') && !viewerSiteOwner);

  // 详情弹窗里的操作以详情数据为准，列表数据兜底
  const detailItem: UserItem | null = detailUser
    ? {
        ...detailUser,
        status: detailData?.user.id === detailUser.id ? detailData.user.status : detailUser.status,
        siteOwner: detailData?.user.id === detailUser.id ? detailData.user.siteOwner : detailUser.siteOwner,
      }
    : null;

  /** 用户详情里直接启用 / 禁用账号 */
  async function toggleUserStatus(user: UserItem) {
    const next = user.status === 'ENABLED' ? 'DISABLED' : 'ENABLED';
    if (statusToggling) return;
    setStatusToggling(true);
    try {
      const res = await fetch(`/api/console/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || '操作失败');
      toast(next === 'DISABLED' ? '账号已禁用 无法登录' : '账号已启用');
      setDetailUser((prev) => (prev && prev.id === user.id ? { ...prev, status: next } : prev));
      setDetailData((prev) =>
        prev && prev.user.id === user.id ? { ...prev, user: { ...prev.user, status: next } } : prev
      );
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error');
    }
    setStatusToggling(false);
  }

  /** 解封账号：若该 IP 仍在封禁中，弹窗询问是否连 IP 一起解封 */
  async function handleUnban(user: UserItem) {
    try {
      const res = await fetch('/api/console/bans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unban-user', userId: user.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        ip?: string | null;
        ipBanned?: boolean;
      };
      if (!res.ok) throw new Error(data.error || '解封失败');
      toast('账号已解封');
      // 详情页可能还开着：同步解除封禁状态，按钮直接变「封禁」
      setDetailUser((prev) =>
        prev && prev.id === user.id ? { ...prev, bannedAt: null, banReason: null, banExpiresAt: null } : prev
      );
      if (data.ipBanned && data.ip) setIpUnbanPrompt({ ip: data.ip });
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '解封失败', 'error');
    }
  }

  /** 连 IP 一起解封 */
  async function handleUnbanIp(ip: string) {
    try {
      const res = await fetch('/api/console/bans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unban-ip', ip }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || '解封失败');
      toast('IP 已解封');
      setIpUnbanPrompt(null);
      load();
    } catch (err) {
      toast(err instanceof Error ? err.message : '解封失败', 'error');
    }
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

  // 检索 + 排序后的列表：匹配用户名 昵称 邮箱 手机号，按注册时间排序
  const visibleList = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const rows = q
      ? list.filter((u) =>
          [u.username, u.displayName, u.email ?? '', u.phone ?? ''].some((field) =>
            String(field).toLowerCase().includes(q)
          )
        )
      : list;
    const time = (u: UserItem) => (u.createdAt ? new Date(u.createdAt).getTime() : 0);
    return [...rows].sort((a, b) => (sortDir === 'asc' ? time(a) - time(b) : time(b) - time(a)));
  }, [list, keyword, sortDir]);

  const pageCount = pageSize === 0 ? 1 : Math.max(1, Math.ceil(visibleList.length / pageSize));
  const pageUsers = pageSize === 0
    ? visibleList
    : visibleList.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => {
    setPage(1);
  }, [keyword, pageSize]);

  useEffect(() => {
    setPage((current) => Math.min(current, pageCount));
  }, [pageCount]);

  // 多选：全选当前列表 / 单个切换
  const allChecked = pageUsers.length > 0 && pageUsers.every((u) => selected.includes(u.id));
  // 所选用户含站长时不允许批量禁用 需先转移站长身份
  const selectedHasOwner = list.some((u) => u.siteOwner && selected.includes(u.id));
  const toggleAll = () => setSelected((current) => allChecked
    ? current.filter((id) => !pageUsers.some((u) => u.id === id))
    : [...new Set([...current, ...pageUsers.map((u) => u.id)])]);
  const toggleOne = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  /** 拉取用户详情（资料 / 绑定身份 / 登录安全 / 登录设备） */
  async function fetchDetail(userId: string): Promise<DetailData> {
    const res = await fetch(`/api/console/users/${userId}/detail`);
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || '加载用户详情失败');
    return data as DetailData;
  }

  async function openDetail(user: UserItem) {
    setDetailUser(user);
    setDetailTab('overview');
    setDetailData(null);
    setDetailError('');
    setContentType('posts');
    setContentPage(1);
    setContentData(null);
    setVisitsPage(1);
    setVisitsData(null);
    setLoginsPage(1);
    setLoginsData(null);
    setPluginSections([]);
    setDetailLoading(true);
    try {
      setDetailData(await fetchDetail(user.id));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : '加载用户详情失败');
    }
    setDetailLoading(false);
  }

  /** 拉取「内容」分块数据：系统分块与插件分块共用同一个接口 */
  const loadUserContent = useCallback(
    async (userId: string, type: string, pageNum: number) => {
      setContentLoading(true);
      try {
        // 插件分块 key 带插件前缀，其余按系统分块传 type
        const query = CONTENT_TABS.some((tab) => tab.key === type)
          ? `type=${type}&page=${pageNum}`
          : `type=plugin&key=${encodeURIComponent(type)}&page=${pageNum}`;
        const res = await fetch(`/api/console/users/${userId}/content?${query}`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          total?: number;
          page?: number;
          size?: number;
          items?: UserContentItem[];
        };
        if (!res.ok) throw new Error(data.error || '内容加载失败');
        setContentData({
          total: data.total ?? 0,
          page: data.page ?? pageNum,
          size: data.size ?? 10,
          items: data.items ?? [],
        });
      } catch {
        setContentData({ total: 0, page: pageNum, size: 10, items: [] });
        toast('内容加载失败', 'error');
      }
      setContentLoading(false);
    },
    [toast]
  );

  const detailUserId = detailUser?.id ?? '';
  useEffect(() => {
    if (detailTab !== 'content' || !detailUserId) return;
    void loadUserContent(detailUserId, contentType, contentPage);
  }, [detailTab, detailUserId, contentType, contentPage, loadUserContent]);

  /** 拉取「访问记录」分页数据（访问库全量历史） */
  const loadUserVisits = useCallback(
    async (userId: string, pageNum: number) => {
      setVisitsLoading(true);
      try {
        const res = await fetch(`/api/console/users/${userId}/visits?page=${pageNum}&size=20`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          total?: number;
          page?: number;
          size?: number;
          items?: DetailVisitLog[];
        };
        if (!res.ok) throw new Error(data.error || '访问记录加载失败');
        setVisitsData({
          total: data.total ?? 0,
          page: data.page ?? pageNum,
          size: data.size ?? 20,
          items: data.items ?? [],
        });
      } catch {
        setVisitsData({ total: 0, page: pageNum, size: 20, items: [] });
        toast('访问记录加载失败', 'error');
      }
      setVisitsLoading(false);
    },
    [toast]
  );

  useEffect(() => {
    if (detailTab !== 'visits' || !detailUserId) return;
    void loadUserVisits(detailUserId, visitsPage);
  }, [detailTab, detailUserId, visitsPage, loadUserVisits]);

  /** 拉取「用户登录记录」分页数据（访问库全量历史，含失败） */
  const loadUserLogins = useCallback(
    async (userId: string, pageNum: number) => {
      setLoginsLoading(true);
      try {
        const res = await fetch(`/api/console/users/${userId}/logins?page=${pageNum}&size=20`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          total?: number;
          page?: number;
          size?: number;
          items?: DetailLoginLog[];
        };
        if (!res.ok) throw new Error(data.error || '登录记录加载失败');
        setLoginsData({
          total: data.total ?? 0,
          page: data.page ?? pageNum,
          size: data.size ?? 20,
          items: data.items ?? [],
        });
      } catch {
        setLoginsData({ total: 0, page: pageNum, size: 20, items: [] });
        toast('登录记录加载失败', 'error');
      }
      setLoginsLoading(false);
    },
    [toast]
  );

  useEffect(() => {
    if (detailTab !== 'logins' || !detailUserId) return;
    void loadUserLogins(detailUserId, loginsPage);
  }, [detailTab, detailUserId, loginsPage, loadUserLogins]);

  /** 拉取插件声明的「内容」分块（数量为 0 的分块由接口过滤掉） */
  const loadContentSections = useCallback(async (userId: string) => {
    setSectionsLoading(true);
    try {
      const res = await fetch(`/api/console/users/${userId}/content?type=sections`, { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        sections?: { key: string; label: string; total: number }[];
      };
      setPluginSections(res.ok && Array.isArray(data.sections) ? data.sections : []);
    } catch {
      setPluginSections([]);
    }
    setSectionsLoading(false);
  }, []);

  useEffect(() => {
    if (detailTab !== 'content' || !detailUserId) return;
    void loadContentSections(detailUserId);
  }, [detailTab, detailUserId, loadContentSections]);

  // 其它页面跳转过来（?user=<id>）直接打开该用户详情，打开后清掉参数避免刷新重复弹出
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('user');
    if (!id) return;
    let alive = true;
    (async () => {
      try {
        const data = await fetchDetail(id);
        if (!alive) return;
        setDetailUser({
          ...data.user,
          // 详情接口的角色行不带 userId，列表态需要，这里补齐
          roles: data.user.roles.map((r) => ({ userId: data.user.id, roleId: r.roleId, role: r.role })),
        });
        setDetailTab('overview');
        setDetailError('');
        setDetailData(data);
      } catch { /* 用户不存在或无权查看，忽略 */ }
      window.history.replaceState(null, '', '/console/system/users');
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 退登设备：传 sessionId 下线单台，不传则下线该用户全部设备 */  async function revokeSession(sessionId?: string) {
    if (!detailUser || revoking) return;
    const key = sessionId || '__all__';
    setRevoking(key);
    try {
      const res = await fetch(`/api/console/users/${detailUser.id}/sessions`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sessionId ? { sessionId } : {}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '下线失败');
      const revoked = Number(data?.revoked ?? 0);
      toast(sessionId ? '该设备已下线' : `已下线 ${revoked} 台设备`);
      // 下线成功后刷新设备列表（刷新失败保留旧数据 不影响下线结果）
      try {
        setDetailData(await fetchDetail(detailUser.id));
      } catch {
        /* 忽略刷新失败 */
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '下线失败', 'error');
    }
    setRevoking('');
    setRevokeAllOpen(false);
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

  // 详情头部角色：优先详情接口数据，加载完成前用列表数据兜底
  const detailRoles = detailData?.user.roles ?? detailUser?.roles ?? [];
  // 查看自己时当前登录设备不可下线，批量下线也只处理其他设备
  const hasCurrentSession = Boolean(detailData?.sessions.some((s) => s.current));

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-hidden">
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
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-bg anim-fade-in-up" style={{ animationDelay: '0.05s' }}>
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
            {/* 检索与排序：用户名 / 昵称 / 联系方式 + 注册时间顺序 */}
            <div className="flex flex-col gap-2.5 border-b border-line px-4 py-3 sm:flex-row sm:items-center sm:px-5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
                <input
                  type="search"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索用户名 昵称 邮箱 手机号"
                  className="w-full rounded border border-line bg-bg py-2 pl-9 pr-9 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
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
                <span className="text-xs text-fg-muted">
                  {keyword ? `匹配 ${visibleList.length} 位 / 共 ${list.length} 位` : `共 ${list.length} 位用户`}
                </span>
                <label className="flex items-center gap-2 text-xs text-fg-muted">
                  每页
                  <select
                    value={pageSize}
                    onChange={(event) => setPageSize(Number(event.target.value))}
                    className="rounded border border-line bg-bg px-2 py-1.5 text-xs text-fg outline-none focus:border-primary"
                    aria-label="每页显示用户数"
                  >
                    <option value={20}>20 条</option>
                    <option value={50}>50 条</option>
                    <option value={100}>100 条</option>
                    <option value={0}>全部</option>
                  </select>
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-fg-muted">注册时间</span>
                  <div
                    className="flex items-center rounded-full border border-line p-0.5"
                    title="按注册时间排序"
                  >
                    {(
                      [
                        ['asc', '最早在前'],
                        ['desc', '最新在前'],
                      ] as const
                    ).map(([dir, label]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setSortDir(dir)}
                        aria-pressed={sortDir === dir}
                        className={`rounded-full px-3 py-1 text-xs transition-all duration-200 active:scale-95 ${
                          sortDir === dir
                            ? 'bg-primary text-white shadow-sm'
                            : 'text-fg-muted hover:text-fg'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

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
                    disabled={batching || selectedHasOwner}
                    onClick={() => runBatch('disable')}
                    title={selectedHasOwner ? '所选用户包含站长 不能禁用 请先转移站长身份' : undefined}
                    className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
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

            {/* 用户表格：容器内横向滚动 按页面宽度自适应 */}
            <div
              className="min-h-0 max-w-full flex-1 overflow-auto overscroll-contain touch-pan-x"
              style={{ WebkitOverflowScrolling: 'touch' }}
              onWheel={(event) => {
                const element = event.currentTarget;
                const canScrollVertically = element.scrollHeight > element.clientHeight;
                const canScrollHorizontally = element.scrollWidth > element.clientWidth;
                if (canScrollVertically || (event.shiftKey && canScrollHorizontally)) event.stopPropagation();
              }}
            >
              <table className="w-full min-w-[860px] table-fixed text-sm">
                <colgroup>
                  <col className="w-12" />
                  <col className="w-[18%]" />
                  <col className="w-[20%]" />
                  <col className="w-[14%]" />
                  <col className="w-[13%]" />
                  <col className="w-[8%]" />
                  <col className="w-[15%]" />
                  <col className="w-[132px]" />
                </colgroup>
                <thead className="sticky top-0 z-10">
                  <tr className="whitespace-nowrap border-b border-line bg-bg-secondary text-left text-xs text-fg-muted">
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
                <tbody className="stagger">
                  {pageUsers.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-14 text-center text-sm text-fg-muted">
                        没有匹配的用户
                      </td>
                    </tr>
                  )}
                  {pageUsers.map((user) => {
                    // 封禁优先展示：被禁用同时被封禁时以封禁为准
                    const badge = user.bannedAt
                      ? { text: '已封禁', cls: 'bg-red-50 text-red-500' }
                      : statusBadge(user.status);
                    const checked = selected.includes(user.id);
                    return (
                      <tr
                        key={user.id}
                        className={`border-b border-line transition-colors duration-200 hover:bg-bg-secondary/60 ${checked ? 'bg-primary/[0.04]' : ''}`}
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
                                {user.siteOwner && <SiteOwnerBadge />}
                              </div>
                              <p className="truncate text-xs text-fg-muted">@{user.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="overflow-hidden px-3 py-3 text-xs sm:px-4">
                          <span
                            className={`inline-flex items-center gap-1 ${user.email && !user.emailVerified ? 'text-red-500' : 'text-fg-muted'}`}
                            title={user.emailVerified ? '邮箱已验证' : '邮箱未验证'}
                          >
                            <span className="min-w-0 truncate">{user.email || '-'}</span>
                            {user.email ? (
                              user.emailVerified ? (
                                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-500" />
                              ) : (
                                <ShieldAlert className="h-3 w-3 shrink-0 text-red-500" />
                              )
                            ) : null}
                          </span>
                        </td>
                        <td className="overflow-hidden px-3 py-3 text-xs sm:px-4">
                          {user.phone ? (
                            <span
                              className={`inline-flex items-center gap-1 ${user.phoneVerified ? 'text-fg-muted' : 'text-red-500'}`}
                              title={user.phoneVerified ? '手机号已验证' : '手机号未验证'}
                            >
                              <span className="truncate">{user.phone}</span>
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
                        <td className="overflow-hidden px-3 py-3 sm:px-4">
                          <div className="flex flex-wrap gap-1">
                            {(user.roles ?? []).length === 0 ? (
                              <span className="text-xs text-fg-muted/60">无角色</span>
                            ) : (
                              (user.roles ?? []).map((r) => (
                                <span
                                  key={r.roleId}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  {r.role.displayName || r.role.name}
                                </span>
                              ))
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            title={
                              user.bannedAt
                                ? user.banExpiresAt
                                  ? `封禁到期 ${fmtDateTime(user.banExpiresAt)}`
                                  : '永久封禁'
                                : undefined
                            }
                            className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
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
                              title={
                                isBanProtected(user) && !user.bannedAt
                                  ? user.siteOwner
                                    ? '站长账号不能被封禁'
                                    : '超级管理员账号只能由站长封禁'
                                  : user.bannedAt
                                    ? '解封账号'
                                    : '封禁账号'
                              }
                              disabled={isBanProtected(user) && !user.bannedAt}
                              onClick={() =>
                                user.bannedAt
                                  ? void handleUnban(user)
                                  : void openBanDialog(user)
                              }
                              className={`rounded p-2 transition-all duration-200 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${
                                user.bannedAt
                                  ? 'text-red-500 hover:bg-emerald-50 hover:text-emerald-600'
                                  : 'text-fg-muted hover:bg-red-50 hover:text-red-500'
                              }`}
                            >
                              {user.bannedAt ? (
                                <ShieldOff className="h-4 w-4" />
                              ) : (
                                <ShieldBan className="h-4 w-4" />
                              )}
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

            <div className="flex flex-col gap-3 border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <span className="text-xs text-fg-muted">
                {visibleList.length === 0 ? '显示 0 位用户' : pageSize === 0
                  ? `显示全部 ${visibleList.length} 位用户`
                  : `显示 ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, visibleList.length)} 位，共 ${visibleList.length} 位`}
              </span>
              {pageSize !== 0 && pageCount > 1 && (
                <nav aria-label="用户列表分页" className="flex flex-wrap items-center gap-1 self-end sm:self-auto">
                  <button type="button" onClick={() => setPage(1)} disabled={page === 1} className="rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40">首页</button>
                  <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1} className="rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40">上一页</button>
                  <span className="min-w-16 px-2 text-center text-xs text-fg-muted">{page} / {pageCount}</span>
                  <button type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page === pageCount} className="rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40">下一页</button>
                  <button type="button" onClick={() => setPage(pageCount)} disabled={page === pageCount} className="rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-colors hover:bg-bg-secondary disabled:cursor-not-allowed disabled:opacity-40">末页</button>
                </nav>
              )}
            </div>

          </>
        )}
      </div>

      {/* 用户详情：多标签展示资料 / 绑定身份 / 登录安全 / 登录设备（可退登） */}
      <Modal
        open={!!detailUser}
        onClose={() => setDetailUser(null)}
        title={`用户详情 · ${detailUser?.displayName || detailUser?.username || ''}`}
        maxWidth="max-w-3xl"
      >
        {detailUser && (
          <div className="space-y-4">
            {/* 头部摘要 */}
            <div className="anim-fade-in flex items-center gap-3 rounded-lg border border-line bg-bg-secondary/40 p-3">
              {detailData?.user.avatar ? (
                <img
                  src={detailData.user.avatar}
                  alt=""
                  className="h-12 w-12 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
                  {(detailUser.displayName || detailUser.username || '?').slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate text-sm font-semibold">
                    {detailData?.user.displayName || detailUser.displayName || detailUser.username}
                  </span>
                  <span className="truncate text-xs text-fg-muted">@{detailUser.username}</span>
                  {detailData?.user.siteOwner && <SiteOwnerBadge />}
                  <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${statusBadge(detailData?.user.status ?? detailUser.status).cls}`}>
                    {statusBadge(detailData?.user.status ?? detailUser.status).text}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {detailRoles.length === 0 ? (
                    <span className="text-xs text-fg-muted/60">无角色</span>
                  ) : (
                    detailRoles.map((r) => (
                      <span key={r.roleId} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                        <ShieldCheck className="h-3 w-3" />
                        {r.role.displayName || r.role.name}
                      </span>
                    ))
                  )}
                </div>
              </div>
              {/* 快捷操作：禁用 / 启用、封禁 / 解封 */}
              {detailItem && (
                <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={statusToggling || Boolean(detailItem.siteOwner)}
                    title={
                      detailItem.siteOwner
                        ? '站长账号不能被禁用 请先转移站长身份'
                        : detailItem.status === 'ENABLED'
                          ? '禁用后无法登录'
                          : '恢复账号登录'
                    }
                    onClick={() => void toggleUserStatus(detailItem)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Power className="h-3 w-3" strokeWidth={1.6} />
                    {detailItem.status === 'ENABLED' ? '禁用' : '启用'}
                  </button>
                  {detailItem.bannedAt ? (
                    <button
                      type="button"
                      onClick={() => void handleUnban(detailItem)}
                      className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95"
                    >
                      <ShieldOff className="h-3 w-3" strokeWidth={1.6} />
                      解封
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBanProtected(detailItem)}
                      title={isBanProtected(detailItem) ? '站长账号不能被封禁；超级管理员只能由站长封禁' : '封禁该账号'}
                      onClick={() => void openBanDialog(detailItem)}
                      className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-red-200 hover:text-red-500 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ShieldBan className="h-3 w-3" strokeWidth={1.6} />
                      封禁
                    </button>
                  )}
                </div>
              )}
            </div>

            {detailLoading && !detailData ? (
              <div className="space-y-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="skeleton h-10 w-full" />
                ))}
              </div>
            ) : detailError ? (
              <div className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-500">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {detailError}
              </div>
            ) : detailData ? (
              <>
                {/* 标签栏：系统标签 + 插件 userDetailTab */}
                <div
                  ref={detailTabBarRef}
                  onPointerDown={(e) => {
                    if (e.pointerType !== 'mouse' || e.button !== 0) return;
                    suppressTabClickRef.current = false;
                    detailTabDragRef.current = { startX: e.clientX, startLeft: e.currentTarget.scrollLeft, moved: false };
                  }}
                  onPointerMove={(e) => {
                    const drag = detailTabDragRef.current;
                    if (!drag) return;
                    const dx = e.clientX - drag.startX;
                    if (Math.abs(dx) > 3) drag.moved = true;
                    e.currentTarget.scrollLeft = drag.startLeft - dx;
                  }}
                  onPointerUp={() => {
                    const drag = detailTabDragRef.current;
                    if (!drag) return;
                    suppressTabClickRef.current = drag.moved;
                    detailTabDragRef.current = null;
                  }}
                  onPointerLeave={() => {
                    detailTabDragRef.current = null;
                  }}
                  onPointerCancel={() => {
                    detailTabDragRef.current = null;
                  }}
                  className="flex cursor-grab select-none gap-1 overflow-x-auto border-b border-line pb-2 active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {DETAIL_TABS.map((t) => {
                    const count =
                      t.key === 'bindings'
                        ? detailData.identities.length
                        : t.key === 'devices'
                          ? detailData.sessions.length
                          : t.key === 'logins'
                            ? (loginsData?.total ?? 0)
                            : t.key === 'history'
                              ? detailData.usernameHistory.length
                              : 0;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={(e) => {
                          if (suppressTabClickRef.current) {
                            suppressTabClickRef.current = false;
                            e.preventDefault();
                            return;
                          }
                          setDetailTab(t.key);
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
                          detailTab === t.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                        }`}
                      >
                        <t.icon className="h-3.5 w-3.5" />
                        {t.label}
                        {count > 0 && <span className="text-[10px] opacity-70">{count}</span>}
                      </button>
                    );
                  })}
                  {detailTabs.map((t) => {
                    const key = `plugin:${t.pluginSlug}:${t.key}`;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={(e) => {
                          if (suppressTabClickRef.current) {
                            suppressTabClickRef.current = false;
                            e.preventDefault();
                            return;
                          }
                          setDetailTab(key);
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-95 ${
                          detailTab === key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                <div key={detailTab} className="anim-fade-in">
                  {/* 概览 */}
                  {detailTab === 'overview' && (
                    <div className="space-y-3">
                      <div className="grid gap-x-6 sm:grid-cols-2">
                        <InfoRow label="用户名">@{detailData.user.username}</InfoRow>
                        <InfoRow label="显示名称">{detailData.user.displayName || '—'}</InfoRow>
                        <InfoRow label="邮箱">
                          {detailData.user.email ? (
                            <span className={detailData.user.emailVerified ? '' : 'text-red-500'}>
                              {detailData.user.email}
                              {detailData.user.emailVerified ? ' 已验证' : ' 未验证'}
                            </span>
                          ) : (
                            '未绑定'
                          )}
                        </InfoRow>
                        <InfoRow label="手机号">
                          {detailData.user.phone ? (
                            <span className={detailData.user.phoneVerified ? '' : 'text-red-500'}>
                              {detailData.user.phone}
                              {detailData.user.phoneVerified ? ' 已验证' : ' 未验证'}
                            </span>
                          ) : (
                            '未绑定'
                          )}
                        </InfoRow>
                        <InfoRow label="注册时间">{fmtDate(detailData.user.createdAt)}</InfoRow>
                        <InfoRow label="资料更新">{fmtDate(detailData.user.updatedAt)}</InfoRow>
                        <InfoRow label="最后登录">{fmtDateTime(detailData.user.lastLoginAt)}</InfoRow>
                        <InfoRow label="最后登录 IP">
                          {detailData.user.lastLoginIp ? (
                            <span className="text-xs">
                              {detailData.user.lastLoginIp}
                              {detailData.lastLoginLocation ? (
                                <span className="text-fg-muted"> · {detailData.lastLoginLocation}</span>
                              ) : null}
                            </span>
                          ) : (
                            '—'
                          )}
                        </InfoRow>
                        <InfoRow label="登录失败次数">
                          {detailData.user.loginFailCount > 0 ? (
                            <span className="text-red-500">{detailData.user.loginFailCount} 次</span>
                          ) : (
                            '0 次'
                          )}
                        </InfoRow>
                        <InfoRow label="锁定至">
                          {detailData.user.lockedUntil ? (
                            <span className={new Date(detailData.user.lockedUntil).getTime() > Date.now() ? 'text-red-500' : ''}>
                              {fmtDate(detailData.user.lockedUntil)}
                            </span>
                          ) : (
                            '未锁定'
                          )}
                        </InfoRow>
                        <InfoRow label="内容">
                          <span className="text-xs text-fg-muted">
                            文章 {detailData.stats.posts} · 评论 {detailData.stats.comments} · 说说 {detailData.stats.moments}
                          </span>
                        </InfoRow>
                        <InfoRow label="用户 ID">
                          <span className="text-xs text-fg-muted">{detailData.user.id}</span>
                        </InfoRow>
                      </div>
                      {(detailData.user.bio || detailData.user.description) && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {detailData.user.bio && (
                            <div className="rounded border border-line px-3 py-2">
                              <p className="mb-0.5 text-xs text-fg-muted">个人简介</p>
                              <p className="whitespace-pre-wrap break-words text-sm">{detailData.user.bio}</p>
                            </div>
                          )}
                          {detailData.user.description && (
                            <div className="rounded border border-line px-3 py-2">
                              <p className="mb-0.5 text-xs text-fg-muted">个人描述</p>
                              <p className="whitespace-pre-wrap break-words text-sm">{detailData.user.description}</p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 账号绑定：邮箱 / 手机号 / 密码 / LDAP / 第三方 / 插件登录方式 */}
                  {detailTab === 'bindings' && (
                    <div className="space-y-3">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="rounded border border-line px-3 py-2">
                          <p className="text-xs text-fg-muted">邮箱</p>
                          <p className="mt-1 break-all text-sm">{detailData.user.email || '未绑定'}</p>
                          <p className="mt-0.5 text-xs">
                            {detailData.user.email ? (
                              detailData.user.emailVerified ? (
                                <span className="text-emerald-600">已验证</span>
                              ) : (
                                <span className="text-red-500">未验证</span>
                              )
                            ) : (
                              <span className="text-fg-muted">—</span>
                            )}
                          </p>
                        </div>
                        <div className="rounded border border-line px-3 py-2">
                          <p className="text-xs text-fg-muted">手机号</p>
                          <p className="mt-1 break-all text-sm">{detailData.user.phone || '未绑定'}</p>
                          <p className="mt-0.5 text-xs">
                            {detailData.user.phone ? (
                              detailData.user.phoneVerified ? (
                                <span className="text-emerald-600">已验证</span>
                              ) : (
                                <span className="text-red-500">未验证</span>
                              )
                            ) : (
                              <span className="text-fg-muted">—</span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div>
                        <p className="mb-2 text-sm font-medium">
                          已绑定身份
                          <span className="ml-1.5 text-xs text-fg-muted">{detailData.identities.length} 项</span>
                        </p>
                        {detailData.identities.length === 0 ? (
                          <p className="rounded border border-dashed border-line px-4 py-3 text-center text-xs text-fg-muted">
                            暂无第三方 / LDAP / 插件登录方式绑定
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {detailData.identities.map((it) => (
                              <li
                                key={it.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => setIdentityDetail(it)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') setIdentityDetail(it);
                                }}
                                className="flex cursor-pointer flex-wrap items-center gap-2.5 rounded border border-line px-3 py-2 transition-all duration-200 hover:border-primary/40 hover:bg-bg-secondary/40 active:scale-[0.99]"
                              >
                                {it.avatar ? (
                                  <img src={it.avatar} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                                ) : (
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-fg-muted">
                                    {it.iconKey ? (
                                      <ProviderIcon providerKey={it.iconKey as ProviderKey} className="h-4 w-4" />
                                    ) : (
                                      <Link2 className="h-3.5 w-3.5" />
                                    )}
                                  </span>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm">{it.label}</span>
                                    <span className="rounded-full bg-bg-secondary px-1.5 py-0.5 text-[10px] text-fg-muted">
                                      {IDENTITY_KIND_LABELS[it.kind]}
                                    </span>
                                    {it.displayName && (
                                      <span className="text-xs text-fg-muted">{it.displayName}</span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 break-all text-xs text-fg-muted">标识 {it.identifier}</p>
                                </div>
                                <div className="text-right text-xs text-fg-muted">
                                  <p>绑定 {fmtDate(it.boundAt)}</p>
                                  <p>最近使用 {fmtDate(it.lastUsedAt)}</p>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 登录安全：通行密钥 + Authenticator 验证器 */}
                  {detailTab === 'security' && (
                    <div className="space-y-4">
                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                          <KeyRound className="h-3.5 w-3.5 text-fg-muted" />
                          通行密钥
                          <span className="text-xs text-fg-muted">{detailData.passkeys.length} 个</span>
                        </p>
                        {detailData.passkeys.length === 0 ? (
                          <p className="rounded border border-dashed border-line px-4 py-3 text-center text-xs text-fg-muted">
                            未绑定通行密钥
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {detailData.passkeys.map((p) => (
                              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2">
                                <div className="min-w-0">
                                  <p className="text-sm">{p.name || '通行密钥'}</p>
                                  <p className="mt-0.5 text-xs text-fg-muted">
                                    {p.deviceType === 'multiDevice' ? '可同步设备' : p.deviceType === 'singleDevice' ? '单设备' : '设备类型未知'}
                                    {p.backedUp ? ' · 已云备份' : ''}
                                  </p>
                                </div>
                                <div className="text-right text-xs text-fg-muted">
                                  <p>添加 {fmtDate(p.createdAt)}</p>
                                  <p>最近使用 {fmtDate(p.lastUsedAt)}</p>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-sm font-medium">
                          <ShieldCheck className="h-3.5 w-3.5 text-fg-muted" />
                          Authenticator 验证器
                          <span className="text-xs text-fg-muted">{detailData.authenticators.length} 个</span>
                        </p>
                        {detailData.authenticators.length === 0 ? (
                          <p className="rounded border border-dashed border-line px-4 py-3 text-center text-xs text-fg-muted">
                            未绑定验证器
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {detailData.authenticators.map((a) => (
                              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2">
                                <p className="text-sm">{a.name}</p>
                                <div className="text-right text-xs text-fg-muted">
                                  <p>绑定 {fmtDate(a.createdAt)}</p>
                                  <p>最近使用 {fmtDate(a.lastUsedAt)}</p>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 登录设备：可单台下线 / 全部下线 */}
                  {detailTab === 'devices' && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-fg-muted">共 {detailData.sessions.length} 台在线设备</p>
                        {canUpdate && detailData.sessions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setRevokeAllOpen(true)}
                            disabled={!!revoking}
                            className="inline-flex items-center gap-1.5 rounded border border-red-200 px-3 py-1.5 text-xs text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-95 disabled:opacity-60"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            {hasCurrentSession ? '下线其他设备' : '全部下线'}
                          </button>
                        )}
                      </div>
                      {detailData.sessions.length === 0 ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          暂无活跃会话
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {detailData.sessions.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center gap-2.5 rounded border border-line px-3 py-2">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-fg-muted">
                                <Monitor className="h-4 w-4" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-sm">{s.device || '未知设备'}</span>
                                  <span className="rounded-full bg-bg-secondary px-1.5 py-0.5 text-[10px] text-fg-muted">
                                    {formatLoginMethod(s.loginMethod)}
                                  </span>
                                  {s.current && (
                                    <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-600">当前</span>
                                  )}
                                </div>
                                <p className="mt-0.5 break-all text-xs text-fg-muted">
                                  {s.ip || '-'}
                                  {s.location ? ` · ${s.location}` : ''}
                                </p>
                                <p className="mt-0.5 truncate text-[11px] text-fg-muted" title={s.userAgent || ''}>
                                  UA {s.userAgent || '未记录'}
                                </p>
                                <p className="text-xs text-fg-muted">
                                  最近活跃 {fmtDate(s.lastActiveAt)}
                                  {typeof s.remainingDays === 'number' ? ` · 剩余 ${s.remainingDays} 天` : ''}
                                </p>
                              </div>
                              {canUpdate && (
                                <button
                                  type="button"
                                  onClick={() => revokeSession(s.id)}
                                  disabled={!!revoking || s.current}
                                  title={s.current ? '当前登录设备不可下线' : '下线该设备'}
                                  className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-red-300 hover:bg-red-50 hover:text-red-500 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  {revoking === s.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <LogOut className="h-3.5 w-3.5" />
                                  )}
                                  下线
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {!canUpdate && (
                        <p className="text-xs text-fg-muted">当前账号没有「更新用户」权限 无法下线设备</p>
                      )}
                    </div>
                  )}

                  {/* 内容：六个分块各自分页展示 */}
                  {detailTab === 'content' && (
                    <div className="space-y-3">
                      <div
                        ref={contentTabBarRef}
                        onPointerDown={(e) => {
                          if (e.pointerType !== 'mouse' || e.button !== 0) return;
                          suppressContentClickRef.current = false;
                          contentTabDragRef.current = {
                            startX: e.clientX,
                            startLeft: e.currentTarget.scrollLeft,
                            moved: false,
                          };
                        }}
                        onPointerMove={(e) => {
                          const drag = contentTabDragRef.current;
                          if (!drag) return;
                          const dx = e.clientX - drag.startX;
                          if (Math.abs(dx) > 3) drag.moved = true;
                          e.currentTarget.scrollLeft = drag.startLeft - dx;
                        }}
                        onPointerUp={() => {
                          const drag = contentTabDragRef.current;
                          if (!drag) return;
                          suppressContentClickRef.current = drag.moved;
                          contentTabDragRef.current = null;
                        }}
                        onPointerLeave={() => {
                          contentTabDragRef.current = null;
                        }}
                        onPointerCancel={() => {
                          contentTabDragRef.current = null;
                        }}
                        className="flex cursor-grab select-none gap-1.5 overflow-x-auto pb-1 active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                      >
                        {CONTENT_TABS.map((tab) => {
                          const active = contentType === tab.key;
                          return (
                            <button
                              key={tab.key}
                              type="button"
                              onClick={() => {
                                // 拖动查看分块后不触发切换
                                if (suppressContentClickRef.current) {
                                  suppressContentClickRef.current = false;
                                  return;
                                }
                                setContentType(tab.key);
                                setContentPage(1);
                              }}
                              className={`inline-flex shrink-0 items-center gap-1 rounded border px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                                active
                                  ? 'border-primary/30 bg-primary/10 text-primary'
                                  : 'border-line text-fg-muted hover:border-primary hover:text-primary'
                              }`}
                            >
                              {tab.label}
                              <span className="text-[10px] opacity-70">{detailData.stats[tab.stat]}</span>
                            </button>
                          );
                        })}
                        {/* 插件分块：插件声明 userContentSection 后自动出现在系统六类之后 */}
                        {pluginSections.map((section) => {
                          const active = contentType === section.key;
                          return (
                            <button
                              key={section.key}
                              type="button"
                              onClick={() => {
                                // 拖动查看分块后不触发切换
                                if (suppressContentClickRef.current) {
                                  suppressContentClickRef.current = false;
                                  return;
                                }
                                setContentType(section.key);
                                setContentPage(1);
                              }}
                              className={`inline-flex shrink-0 items-center gap-1 rounded border px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                                active
                                  ? 'border-primary/30 bg-primary/10 text-primary'
                                  : 'border-line text-fg-muted hover:border-primary hover:text-primary'
                              }`}
                            >
                              {section.label}
                              <span className="text-[10px] opacity-70">{section.total}</span>
                            </button>
                          );
                        })}
                        {sectionsLoading && <span className="skeleton h-6 w-20 shrink-0" />}
                      </div>

                      {contentLoading ? (
                        <div className="space-y-2">
                          {[0, 1, 2].map((i) => (
                            <div key={i} className="skeleton h-9 w-full" />
                          ))}
                        </div>
                      ) : !contentData || contentData.items.length === 0 ? (
                        <p className="rounded border border-dashed border-line px-4 py-8 text-center text-xs text-fg-muted">
                          暂无
                          {CONTENT_TABS.find((t) => t.key === contentType)?.label ??
                            pluginSections.find((s) => s.key === contentType)?.label ??
                            '内容'}
                        </p>
                      ) : (
                        <ul className="divide-y divide-line rounded border border-line">
                          {contentData.items.map((item) => {
                            // 插件内容可以不声明状态与时间，缺失时整块不渲染
                            const meta = item.status ? contentStatusMeta(item.status) : null;
                            return (
                              <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                                {meta && (
                                  <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${meta.cls}`}>
                                    {meta.text}
                                  </span>
                                )}
                                <span className="min-w-0 flex-1 truncate text-sm" title={item.title}>
                                  {item.title}
                                </span>
                                {item.meta && (
                                  <span className="max-w-[40%] truncate text-[11px] text-fg-muted">{item.meta}</span>
                                )}
                                {item.url && (
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[11px] text-primary transition-opacity hover:opacity-70"
                                  >
                                    打开
                                  </a>
                                )}
                                {item.createdAt && (
                                  <span className="shrink-0 text-[11px] text-fg-muted">
                                    {new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {contentData && contentData.total > contentData.size && (
                        <div className="flex items-center justify-between text-xs text-fg-muted">
                          <span>
                            第 {contentData.page} / {Math.ceil(contentData.total / contentData.size)} 页 · 共{' '}
                            {contentData.total} 条
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={contentPage <= 1 || contentLoading}
                              onClick={() => setContentPage((p) => Math.max(1, p - 1))}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              上一页
                            </button>
                            <button
                              type="button"
                              disabled={contentPage * contentData.size >= contentData.total || contentLoading}
                              onClick={() => setContentPage((p) => p + 1)}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              下一页
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 用户登录记录：访问库全量历史（含失败），点击分页时才加载 */}
                  {detailTab === 'logins' && (
                    <div>
                      {loginsLoading && !loginsData ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          加载中…
                        </p>
                      ) : !loginsData || loginsData.items.length === 0 ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          没有登录记录
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {loginsData.items.map((log) => (
                            <li key={log.id} className="rounded border border-line px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                                    log.success ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'
                                  }`}
                                  title={log.reason || ''}
                                >
                                  {log.success ? '成功' : '失败'}
                                </span>
                                <span className="text-sm">{formatLoginMethod(log.method)}</span>
                                <span className="ml-auto text-xs text-fg-muted">{fmtDate(log.createdAt)}</span>
                              </div>
                              <p className="mt-0.5 break-all text-xs text-fg-muted">
                                {log.ip || '-'}
                                {log.ipLocation ? ` · ${log.ipLocation}` : ''}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-fg-muted" title={log.userAgent || ''}>
                                UA {log.userAgent || '未记录'}
                              </p>
                              {!log.success && log.reason && (
                                <p className="mt-0.5 text-[11px] text-red-500">
                                  {log.reason === 'AUTH_FAILED'
                                    ? '凭证校验失败'
                                    : log.reason === 'LOCKED'
                                      ? '失败次数过多已锁定'
                                      : log.reason}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {loginsData && loginsData.total > loginsData.size && (
                        <div className="mt-2 flex items-center justify-between text-xs text-fg-muted">
                          <span>
                            第 {loginsData.page} / {Math.ceil(loginsData.total / loginsData.size)} 页 · 共{' '}
                            {loginsData.total} 条
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={loginsPage <= 1 || loginsLoading}
                              onClick={() => setLoginsPage((p) => Math.max(1, p - 1))}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              上一页
                            </button>
                            <button
                              type="button"
                              disabled={loginsPage * loginsData.size >= loginsData.total || loginsLoading}
                              onClick={() => setLoginsPage((p) => p + 1)}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              下一页
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 访问记录：访问库 PageView 全量历史，分页展示 */}
                  {detailTab === 'visits' && (
                    <div>
                      {visitsLoading && !visitsData ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          加载中…
                        </p>
                      ) : !visitsData || visitsData.items.length === 0 ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          没有访问记录
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {visitsData.items.map((visit) => (
                            <li key={visit.id} className="rounded border border-line px-3 py-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className="rounded-full bg-bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-fg-muted"
                                  title="本次访问文档的 HTTP 状态码"
                                >
                                  {visit.status ?? '-'}
                                </span>
                                <span className="max-w-[16rem] truncate font-mono text-xs" title={visit.path}>
                                  {visit.path}
                                </span>
                                <span className="ml-auto text-xs text-fg-muted">{fmtDate(visit.createdAt)}</span>
                              </div>
                              <p className="mt-0.5 break-all text-xs text-fg-muted">
                                {visit.ip || '-'}
                                {visit.location ? ` · ${visit.location}` : ''}
                                {visit.referer ? ` · 来源 ${visit.referer}` : ''}
                              </p>
                              <p className="mt-0.5 truncate text-[11px] text-fg-muted" title={visit.userAgent || ''}>
                                UA {visit.userAgent || '未记录'}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                      {visitsData && visitsData.total > visitsData.size && (
                        <div className="mt-2 flex items-center justify-between text-xs text-fg-muted">
                          <span>
                            第 {visitsData.page} / {Math.ceil(visitsData.total / visitsData.size)} 页 · 共{' '}
                            {visitsData.total} 条
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={visitsPage <= 1 || visitsLoading}
                              onClick={() => setVisitsPage((p) => Math.max(1, p - 1))}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              上一页
                            </button>
                            <button
                              type="button"
                              disabled={visitsPage * visitsData.size >= visitsData.total || visitsLoading}
                              onClick={() => setVisitsPage((p) => p + 1)}
                              className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              下一页
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 用户名历史 */}
                  {detailTab === 'history' && (
                    <div>
                      {detailData.usernameHistory.length === 0 ? (
                        <p className="rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                          没有改名记录
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {detailData.usernameHistory.map((h) => (
                            <li key={`${h.username}-${h.changedAt}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line px-3 py-2">
                              <span className="text-sm">@{h.username}</span>
                              <span className="text-xs text-fg-muted">{fmtDate(h.changedAt)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* 插件提供的详情标签 */}
                  {DETAIL_TABS.every((t) => t.key !== detailTab) && (
                    <div
                      className="text-sm"
                      dangerouslySetInnerHTML={{
                        __html:
                          detailTabs.find((t) => `plugin:${t.pluginSlug}:${t.key}` === detailTab)?.html ?? '',
                      }}
                    />
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}
      </Modal>

      {/* 账号绑定详情：展示该认证方式绑定的全部数据 */}
      <Modal
        open={!!identityDetail}
        onClose={() => setIdentityDetail(null)}
        title={`绑定详情 · ${identityDetail?.label ?? ''}`}
        maxWidth="max-w-xl"
      >
        {identityDetail && (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-lg border border-line bg-bg-secondary/40 p-3">
              {identityDetail.avatar ? (
                <img src={identityDetail.avatar} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg text-fg-muted">
                  {identityDetail.iconKey ? (
                    <ProviderIcon providerKey={identityDetail.iconKey as ProviderKey} className="h-5 w-5" />
                  ) : (
                    <Link2 className="h-4 w-4" />
                  )}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{identityDetail.label}</p>
                <p className="truncate text-xs text-fg-muted">
                  {IDENTITY_KIND_LABELS[identityDetail.kind]} · {identityDetail.provider}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <InfoRow label="标识">{identityDetail.identifier}</InfoRow>
              {identityDetail.displayName && <InfoRow label="昵称">{identityDetail.displayName}</InfoRow>}
              <InfoRow label="绑定时间">{fmtDate(identityDetail.boundAt)}</InfoRow>
              <InfoRow label="最近使用">{fmtDate(identityDetail.lastUsedAt)}</InfoRow>
              {identityDetail.authUrl && <InfoRow label="授权地址">{identityDetail.authUrl}</InfoRow>}
            </div>

            <div>
              <p className="mb-1 text-xs text-fg-muted">资料快照</p>
              <pre className="max-h-72 overflow-auto rounded border border-line bg-bg-secondary/40 p-3 text-[11px] leading-relaxed [scrollbar-width:thin]">
                {prettyJson(identityDetail.rawProfile)}
              </pre>
            </div>
          </div>
        )}
      </Modal>

      {/* 全部设备下线确认（查看自己时保留当前登录设备） */}
      <ConfirmDialog
        open={revokeAllOpen}
        title={hasCurrentSession ? '下线其他设备' : '下线全部设备'}
        message={
          hasCurrentSession
            ? '确定下线除当前登录设备外的全部设备吗 其他设备上的登录会立即失效'
            : `确定让「${detailUser?.displayName || detailUser?.username || ''}」的全部登录设备下线吗 该用户需要重新登录`
        }
        confirmText={hasCurrentSession ? '下线其他设备' : '全部下线'}
        loading={revoking === '__all__'}
        onCancel={() => setRevokeAllOpen(false)}
        onConfirm={() => revokeSession()}
      />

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
            <label className="text-sm text-fg-muted">邮箱{channels.mail ? ' *' : ''}</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              placeholder={channels.mail ? 'user@example.com' : '选填 邮件通知未开启'}
              className={inputClass}
            />
            <p className="text-xs text-fg-muted">
              {channels.mail
                ? '管理员填写后视为已验证 用于接收邮件通知'
                : '后台未开启邮件通知 邮箱选填 管理员填写后视为已验证'}
            </p>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">手机号{channels.sms ? ' *' : ''}</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
              placeholder={channels.sms ? '用于接收短信通知' : '选填 用于接收短信通知'}
              className={inputClass}
            />
            {channels.sms ? (
              <p className="text-xs text-fg-muted">后台已开启短信通知 手机号为必填 管理员填写后视为已验证</p>
            ) : (
              <p className="text-xs text-fg-muted">后台未开启短信通知 手机号选填 管理员填写后视为已验证 留空表示解绑</p>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">{editing ? '重置密码' : '密码 *'}</label>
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
            <label
              className={`flex items-center justify-between rounded border border-line px-3.5 py-2.5 transition-all duration-200 ${
                statusLocked ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:border-primary/40'
              }`}
              title={statusLocked ? '站长账号不能被禁用 请先将站长身份转移给其他超级管理员' : undefined}
            >
              <span className="text-sm">账号状态<span className="ml-1.5 text-xs text-fg-muted">{statusLocked ? '站长账号不可禁用' : '禁用后无法登录'}</span></span>
              <Toggle
                checked={form.enabled}
                onChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
                disabled={statusLocked}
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

      {/* 封禁账号：原因选填，可勾选该账号关联的多个 IP 一起封禁 */}
      <Modal
        open={!!banTarget}
        onClose={() => setBanTarget(null)}
        title="封禁账号"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBanTarget(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              disabled={banning || (banAlsoIp && banIps.length === 0)}
              onClick={() => void handleBan()}
              className="inline-flex items-center gap-1.5 rounded bg-red-500 px-4 py-2 text-sm text-white transition-all duration-200 hover:bg-red-600 active:scale-95 disabled:opacity-60"
            >
              {banning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldBan className="h-3.5 w-3.5" />}
              确认封禁
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-fg-muted">
            将封禁「{banTarget?.displayName || banTarget?.username || ''}」，对方登录时会转到封禁申诉页。
          </p>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">封禁原因（选填，会显示在申诉页）</label>
            <textarea
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
              rows={3}
              maxLength={200}
              placeholder="例如 批量发布垃圾评论"
              className="w-full resize-y rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-fg-muted">封禁时长</label>
            <select
              value={banDays}
              onChange={(e) => setBanDays(Number(e.target.value) || 0)}
              className="w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              <option value={0}>永久封禁</option>
              <option value={1}>1 天</option>
              <option value={3}>3 天</option>
              <option value={7}>7 天</option>
              <option value={30}>30 天</option>
              <option value={90}>90 天</option>
            </select>
            <p className="mt-1 text-[11px] text-fg-muted">到期后自动解封，无需手动处理</p>
          </div>
          <div className="rounded border border-line p-3">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={banAlsoIp}
                disabled={banIpLoading || banIpOptions.length === 0}
                onChange={(e) => setBanAlsoIp(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-primary disabled:opacity-40"
              />
              <span className="min-w-0">
                <span className="block font-medium">同时封禁 IP 地址</span>
                <span className="mt-0.5 block text-xs text-fg-muted">
                  {banIpLoading
                    ? '正在读取该账号关联的 IP…'
                    : banIpOptions.length === 0
                      ? '该账号没有可用的 IP 记录，只能封禁账号本身'
                      : banIpOptions.length > 1
                        ? '该账号关联多个 IP，可勾选要一起封禁的地址；共享出口（公司 / 校园网 / 运营商 NAT）会误伤无关用户，请谨慎选择'
                        : '共享出口（公司 / 校园网 / 运营商 NAT）会误伤无关用户，请谨慎勾选'}
                </span>
              </span>
            </label>
            {banAlsoIp && banIpOptions.length > 0 && (
              <div className="mt-2 max-h-44 space-y-1 overflow-y-auto border-t border-line pt-2">
                {banIpOptions.map((item) => (
                  <label
                    key={item.ip}
                    className="flex items-center gap-2 rounded px-1 py-1 text-xs transition-colors hover:bg-bg-secondary"
                  >
                    <input
                      type="checkbox"
                      checked={banIps.includes(item.ip)}
                      onChange={(e) =>
                        setBanIps((prev) =>
                          e.target.checked ? [...prev, item.ip] : prev.filter((v) => v !== item.ip)
                        )
                      }
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    <span className="font-mono">{item.ip}</span>
                    {item.banned && (
                      <span className="rounded border border-amber-200 bg-amber-50 px-1 text-[10px] text-amber-600">
                        已封禁
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-fg-muted">
                      {new Date(item.lastSeenAt).toLocaleString('zh-CN', { hour12: false })}
                    </span>
                  </label>
                ))}
                <p className="px-1 pt-1 text-[11px] text-fg-muted">已勾选 {banIps.length} 个 IP</p>
              </div>
            )}
          </div>
          <p className="text-[11px] text-fg-muted">封禁后立即吊销该账号的全部登录会话。</p>
        </div>
      </Modal>

      {/* 解封账号后：询问是否连 IP 一起解封 */}
      <Modal
        open={!!ipUnbanPrompt}
        onClose={() => setIpUnbanPrompt(null)}
        title="该 IP 仍在封禁中"
        maxWidth="max-w-sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIpUnbanPrompt(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              只解封账号
            </button>
            <button
              type="button"
              onClick={() => ipUnbanPrompt && void handleUnbanIp(ipUnbanPrompt.ip)}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5"
            >
              <ShieldOff className="h-3.5 w-3.5" />
              一起解封
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-fg-muted">
          IP <span className="font-mono font-medium text-fg">{ipUnbanPrompt?.ip}</span>
          仍处于封禁状态，该 IP 下的访客无法访问本站。是否连同该 IP 一起解封？
        </p>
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
