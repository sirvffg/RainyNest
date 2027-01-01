'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRightLeft,
  Braces,
  Code2,
  FileCode2,
  FileText,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  MessageSquareText,
  MessagesSquare,
  Database,
  Palette,
  RefreshCw,
  Save,
  Plus,
  X,
  ChevronDown,
  Eye,
  EyeOff,
  Search,
  ShieldCheck,
  Send,
  Smartphone,
  Rss,
  Share2,
  ScanFace,
  Trash2,
  Upload,
  UserRound,
  Zap,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Toggle from '@/components/admin/Toggle';
import ImageInput from '@/components/admin/ImageInput';
import HtmlSnippetEditor from '@/components/admin/HtmlSnippetEditor';
import Select from '@/components/admin/Select';
import { OpenGraphPreview, TwitterCardPreview } from '@/components/admin/SocialPreview';
import { parsePathRedirectRules, type PathRedirectRule } from '@/lib/seo/redirect';

type SettingsMap = Record<string, unknown>;

/** 根目录验证文件（settings.siteVerificationFiles 存 JSON 数组） */
interface VerificationFileRow {
  name: string;
  content: string;
}

/** 存储策略行（来自 GET /api/console/settings 的 storagePolicies） */
interface StoragePolicyRow {
  id: string;
  name: string;
  displayName: string;
  provider: string;
  maxSize: number;
  isDefault: boolean;
  enabled: boolean;
  priority: number;
  available: boolean;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

const TABS = [
  { key: 'basic', label: '站点', icon: Globe },
  { key: 'seo', label: 'SEO', icon: Search },
  { key: 'user', label: '用户', icon: UserRound },
  { key: 'comment', label: '评论', icon: MessagesSquare },
  { key: 'links', label: '友链', icon: Link2 },
  { key: 'smtp', label: '通知', icon: Mail },
  { key: 'attachment', label: '附件', icon: HardDrive },
  { key: 'guestbook', label: '留言板', icon: MessageSquareText },
  { key: 'captcha', label: '安全验证', icon: ScanFace },
] as const;

type TabKey = (typeof TABS)[number]['key'];

/** 站点页内的二级分类：基本 / 代码注入 / Markdown / 运维 / 外观 */
const SITE_TABS = [
  { key: 'basic', label: '基本', icon: FileText },
  { key: 'inject', label: '代码注入', icon: Code2 },
  { key: 'markdown', label: 'Markdown', icon: FileCode2 },
  { key: 'ops', label: '运维', icon: ShieldCheck },
  { key: 'appearance', label: '外观', icon: Palette },
] as const;

type SiteTabKey = (typeof SITE_TABS)[number]['key'];

/** 附件页内的二级分类：上传 / 存储 / 清理 / 安全 */
const ATTACH_TABS = [
  { key: 'upload', label: '上传', icon: Upload },
  { key: 'storage', label: '存储', icon: HardDrive },
  { key: 'cleanup', label: '清理', icon: Trash2 },
  { key: 'safety', label: '安全', icon: ShieldCheck },
] as const;

type AttachTabKey = (typeof ATTACH_TABS)[number]['key'];

const PRESET_COLORS = ['#3b82f6', '#0f172a', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

// 搜索引擎站点验证预设：meta 名称为各平台官方给出的 name 值
const SEARCH_ENGINE_VERIFICATIONS = [
  { label: 'Google', meta: 'google-site-verification' },
  { label: 'Bing', meta: 'msvalidate.01' },
  { label: 'Yandex', meta: 'yandex-verification' },
  { label: '百度', meta: 'baidu-site-verification' },
  { label: '搜狗', meta: 'sogou_site_verification' },
  { label: '360', meta: '360-site-verification' },
  { label: '神马', meta: 'shenma-site-verification' },
  { label: '头条', meta: 'bytedance-verification-code' },
];

// 前台申请表单字段的三态：不显示 / 选填 / 必填
const APPLY_FIELD_MODES = [
  { value: 'hidden', label: '不显示' },
  { value: 'optional', label: '选填' },
  { value: 'required', label: '必填' },
];

// 未完成验证账号的限制模式
const UNVERIFIED_RESTRICTIONS = [
  { value: 'none', label: '不限制' },
  { value: 'readonly', label: '只读（只能读取 不能创建 修改 删除）' },
  { value: 'blocked', label: '完全禁止（不能访问任何受保护资源）' },
];

// 邮件发件箱类型
const MAIL_PROVIDERS = [
  { value: 'smtp', label: 'SMTP 服务器' },
  { value: 'aliyun', label: '阿里云邮件推送' },
  { value: 'tencent', label: '腾讯云邮件推送' },
  { value: 'api', label: '通用 API 发信' },
];

// 人机验证方式（全站通用）
const CAPTCHA_MODES = [
  { value: 'ALPHANUMERIC', label: '字符图形验证码' },
  { value: 'ARITHMETIC', label: '算术验证码' },
  { value: 'TURNSTILE', label: 'Cloudflare Turnstile' },
];

// 短信服务商（开关决定启用与否，这里只选具体服务商）
const SMS_PROVIDERS = [
  { value: 'aliyun', label: '阿里云短信' },
  { value: 'tencent', label: '腾讯云短信' },
];

export default function SettingsPage() {
  return (
    <ToastProvider>
      <SettingsContent />
    </ToastProvider>
  );
}

function SettingsContent() {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabKey>('basic');
  // 站点分页：基本 / Markdown / 运维 / 外观
  const [siteTab, setSiteTab] = useState<SiteTabKey>('basic');
  // 通知页内部分页：邮件 / 短信
  const [notifyChannel, setNotifyChannel] = useState<'mail' | 'sms'>('mail');
  // 友链页内部分页：基本 / 申请 / 检测 / 订阅
  const [linkTab, setLinkTab] = useState<'basic' | 'apply' | 'notify' | 'verify' | 'rss'>('basic');
  // 评论分页：基本 / 编辑器 / 验证码 / 头像
  const [commentTab, setCommentTab] = useState<'basic' | 'editor' | 'captcha' | 'avatar' | 'notify'>(
    'basic'
  );
  // 用户分页：注册 / 人机验证（登录配置统一在「身份认证」页面）
  const [userTab, setUserTab] = useState<'register' | 'login' | 'captcha'>('register');
  // SEO 分页：基本 / 站点验证 / 社交卡片 / 结构化数据 / 重定向
  const [seoTab, setSeoTab] = useState<'basic' | 'verify' | 'social' | 'structured' | 'redirect'>('basic');
  // 社交卡片预览：用真实已发布文章渲染，可选不同文章对比效果
  const [previewPosts, setPreviewPosts] = useState<
    Array<{ slug: string; title: string; summary: string | null; coverImage: string | null }>
  >([]);
  const [previewSlug, setPreviewSlug] = useState('');
  // 已登记人机验证场景（含插件登记的）
  const [captchaScenes, setCaptchaScenes] = useState<
    Array<{ id: string; label: string; description?: string; source: 'core' | 'plugin'; enabled: boolean }>
  >([]);

  useEffect(() => {
    if (activeTab !== 'captcha') return;
    let alive = true;
    fetch('/api/console/settings/captcha-scenes', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (alive) setCaptchaScenes(Array.isArray(d.scenes) ? d.scenes : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab]);
  const [settings, setSettings] = useState<SettingsMap>({});
  // 搜索引擎验证：自定义项草稿（预设项直接写 settings.siteVerifications）
  const [verificationDraft, setVerificationDraft] = useState({ meta: '', content: '' });
  // Sitemap 内容来源：内置来源 + 插件注册来源 + 自定义链接
  const [sitemapSources, setSitemapSources] = useState<
    {
      id: string;
      name: string;
      origin: 'system' | 'plugin' | 'custom';
      count: number;
      enabled: boolean;
      urls: string[];
    }[]
  >([]);
  const [sitemapCustomInput, setSitemapCustomInput] = useState('');
  // 设置页展开查看具体链接的来源 id
  const [expandedSitemapSources, setExpandedSitemapSources] = useState<string[]>([]);
  // 接口返回的 canEdit：没有「更改设置」权限时整个界面只读
  const canEdit = settings.canEdit === true;
  // 附件页运行时数据：存储用量与策略列表（只读展示 + 策略操作）
  const policies = Array.isArray(settings.storagePolicies)
    ? (settings.storagePolicies as StoragePolicyRow[])
    : [];
  const storageUsage = (settings.storageUsage ?? {}) as { usedBytes?: number; quotaMb?: number };
  const usedBytes = Number(storageUsage.usedBytes) || 0;
  const quotaMb = Number(storageUsage.quotaMb) || 0;
  // 默认存储库下拉：只列启用且后端可用的策略，空值表示跟随优先级
  const defaultPolicyOptions = [
    { value: '', label: '按优先级自动选（0 最高）' },
    ...policies
      .filter((policy) => policy.enabled && policy.available)
      .map((policy) => ({ value: policy.id, label: policy.displayName })),
  ];
  // 存储迁移目标：只列已注册的插件提供者（内置云端后端直接建策略即可）
  const migrateProviderOptions = (
    (settings.storageProviders as { name: string; pluginSlug: string }[] | undefined) ?? []
  ).map((provider) => ({ value: provider.name, label: `${provider.name}（${provider.pluginSlug}）` }));
  // 发件箱子分页：smtp | aliyun | tencent | api
  const mailChannel = (
    ['smtp', 'aliyun', 'tencent', 'api'].includes(String(settings.mailProvider))
      ? String(settings.mailProvider)
      : 'smtp'
  ) as 'smtp' | 'aliyun' | 'tencent' | 'api';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [testingSms, setTestingSms] = useState(false);
  const [testingScan, setTestingScan] = useState(false);
  // 存储对账 / 迁移
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageReport, setStorageReport] = useState('');
  const [migrateProvider, setMigrateProvider] = useState('');
  // 顶部保存按钮渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);
  // 液态玻璃 Tab 栏：滑块位置 / 首次渲染不带动画 / 鼠标反光
  const tabsNavRef = useRef<HTMLDivElement>(null);
  const tabsAnimatedRef = useRef(false);
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0 });
  const [tabsAnimated, setTabsAnimated] = useState(false);
  /** 附件页二级分类 */
  const [attachTab, setAttachTab] = useState<AttachTabKey>('upload');
  // 声明了上传的插件页面场景（设置 → 附件 → 存储 → 插件页面上传）
  const [pluginSceneList, setPluginSceneList] = useState<
    Array<{ key: string; label: string; pluginName?: string; href?: string }>
  >([]);

  useEffect(() => {
    if (activeTab !== 'attachment' || attachTab !== 'storage') return;
    let alive = true;
    fetch('/api/console/storage-policies', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (alive) setPluginSceneList(Array.isArray(d.pluginScenes) ? d.pluginScenes : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab, attachTab]);

  const measureTab = useCallback(() => {
    const nav = tabsNavRef.current;
    const btn = nav?.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`);
    if (!nav || !btn) return;
    const navRect = nav.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    setTabIndicator({
      left: btnRect.left - navRect.left - nav.clientLeft + nav.scrollLeft - 7,
      width: btnRect.width,
    });
    // 首次定位完成后再开启过渡，避免滑块从 0 宽滑入
    if (!tabsAnimatedRef.current && btnRect.width > 0) {
      tabsAnimatedRef.current = true;
      window.setTimeout(() => setTabsAnimated(true), 120);
    }
  }, [activeTab]);

  // loading 结束后 tab 栏才挂载，需要重新测量
  useLayoutEffect(() => {
    measureTab();
  }, [measureTab, loading]);

  useEffect(() => {
    const onResize = () => measureTab();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measureTab]);

  // 桌面端也能滑动：滚轮把纵向滚动转成横向，按住鼠标可拖动
  const tabsDragRef = useRef({ active: false, startX: 0, startScrollLeft: 0, moved: false });

  useEffect(() => {
    const nav = tabsNavRef.current;
    if (!nav) return;
    const onWheel = (e: WheelEvent) => {
      if (nav.scrollWidth <= nav.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      nav.scrollLeft += e.deltaY;
    };
    nav.addEventListener('wheel', onWheel, { passive: false });
    return () => nav.removeEventListener('wheel', onWheel);
  }, [loading]);

  // 切换 Tab 时把激活项滚动到可视区域内
  useLayoutEffect(() => {
    const nav = tabsNavRef.current;
    const btn = nav?.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`);
    if (!nav || !btn) return;
    const navRect = nav.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const pad = 10;
    if (btnRect.left < navRect.left + pad) {
      nav.scrollTo({ left: nav.scrollLeft - (navRect.left + pad - btnRect.left), behavior: 'smooth' });
    } else if (btnRect.right > navRect.right - pad) {
      nav.scrollTo({ left: nav.scrollLeft + (btnRect.right - navRect.right + pad), behavior: 'smooth' });
    }
  }, [activeTab, loading]);

  function handleTabsPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse') return;
    const nav = e.currentTarget;
    if (nav.scrollWidth <= nav.clientWidth) return;
    tabsDragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: nav.scrollLeft,
      moved: false,
    };
  }

  function handleTabsPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--y', `${e.clientY - rect.top}px`);
    if (!tabsDragRef.current.active) return;
    const dx = e.clientX - tabsDragRef.current.startX;
    // 超过阈值才算拖动：此时才捕获指针，避免影响按钮自身的 click
    if (!tabsDragRef.current.moved && Math.abs(dx) > 4) {
      tabsDragRef.current.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('is-dragging');
    }
    if (!tabsDragRef.current.moved) return;
    e.currentTarget.scrollLeft = tabsDragRef.current.startScrollLeft - dx;
  }

  function handleTabsPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    if (!tabsDragRef.current.active) return;
    const nav = e.currentTarget;
    tabsDragRef.current.active = false;
    nav.classList.remove('is-dragging');
    if (nav.hasPointerCapture(e.pointerId)) nav.releasePointerCapture(e.pointerId);
  }

  // 拖动结束后抑制这次点击，避免误切 Tab
  function handleTabsClickCapture(e: React.MouseEvent<HTMLDivElement>) {
    if (!tabsDragRef.current.moved) return;
    tabsDragRef.current.moved = false;
    e.preventDefault();
    e.stopPropagation();
  }

  // 保存按钮：液态玻璃的鼠标追踪高光
  function handleLiquidMove(e: React.PointerEvent<HTMLButtonElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }

  function handleLiquidLeave(e: React.PointerEvent<HTMLButtonElement>) {
    e.currentTarget.style.setProperty('--mx', '50%');
    e.currentTarget.style.setProperty('--my', '50%');
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/console/settings');
      // 没有「访问设置界面」权限：直接退回控制台
      if (res.status === 401 || res.status === 403) {
        window.location.href = '/console';
        return;
      }
      const data = await res.json();
      setSettings(data ?? {});
    } catch {
      toast('加载设置失败', 'error');
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  function set(key: string, value: unknown) {
    setSettings((s) => ({ ...s, [key]: value }));
  }

  // ═══ Sitemap 内容来源 ═══
  const sitemapDisabled = String(settings.sitemapDisabledSources || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  const sitemapCustomUrls = String(settings.sitemapCustomUrls || '')
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);
  const sitemapExcludedUrls = String(settings.sitemapExcludedUrls || '')
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);

  function toggleSitemapSource(id: string) {
    const next = sitemapDisabled.includes(id)
      ? sitemapDisabled.filter((v) => v !== id)
      : [...sitemapDisabled, id];
    set('sitemapDisabledSources', next.join(','));
  }

  function addSitemapCustomUrl() {
    const value = sitemapCustomInput.trim();
    if (!value || sitemapCustomUrls.includes(value)) return;
    set('sitemapCustomUrls', [...sitemapCustomUrls, value].join('\n'));
    setSitemapCustomInput('');
  }

  function removeSitemapCustomUrl(url: string) {
    set('sitemapCustomUrls', sitemapCustomUrls.filter((v) => v !== url).join('\n'));
  }

  function toggleSitemapExpand(id: string) {
    setExpandedSitemapSources((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }

  // 单条链接隐藏 / 恢复：写入 sitemapExcludedUrls（换行分隔的完整地址）
  function toggleSitemapUrl(url: string) {
    const next = sitemapExcludedUrls.includes(url)
      ? sitemapExcludedUrls.filter((v) => v !== url)
      : [...sitemapExcludedUrls, url];
    set('sitemapExcludedUrls', next.join('\n'));
  }

  // 来源清单由服务端汇总（含插件与自定义），进入运维页或开关变化后重新拉取
  useEffect(() => {
    if (activeTab !== 'basic' || siteTab !== 'ops') return;
    let alive = true;
    fetch('/api/console/sitemap-sources')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (alive && Array.isArray(data?.sources)) setSitemapSources(data.sources);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab, siteTab, settings.sitemapDisabledSources, settings.sitemapCustomUrls]);

  /** 解析插件页面场景 → 存储库映射（settings.storagePolicyScenes 存 JSON 字符串） */
  function pluginScenePolicyMap(): Record<string, string> {
    const raw = settings.storagePolicyScenes;
    if (!raw) return {};
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const map: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === 'string' && value.trim()) map[key] = value.trim();
      }
      return map;
    } catch {
      return {};
    }
  }

  function setPluginScenePolicy(sceneKey: string, policyId: string) {
    const next = { ...pluginScenePolicyMap() };
    if (policyId) next[sceneKey] = policyId;
    else delete next[sceneKey];
    set('storagePolicyScenes', Object.keys(next).length > 0 ? JSON.stringify(next) : '');
  }

  async function handleSave() {
    if (saving || !canEdit) return;
    setSaving(true);
    try {
      const body: SettingsMap = { ...settings };
      // 数字字段空值兜底
      if (body.smtpPort == null || body.smtpPort === '') body.smtpPort = null;
      if (body.usernameHistoryKeepDays == null || body.usernameHistoryKeepDays === '') body.usernameHistoryKeepDays = 10;
      const res = await fetch('/api/console/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const failed = await res.json().catch(() => null);
        throw new Error(String(failed?.error || res.status));
      }
      // 接口返回脱敏后的设置：同步状态，密钥字段回到空值 + hasXxx 标记
      const saved = await res.json().catch(() => null);
      if (saved && typeof saved === 'object') setSettings(saved as SettingsMap);
      // 保存外观时同步主色变量 即时生效；hover 色按主题规则（-32）一起派生，避免沿用旧色
      const color = typeof settings.primaryColor === 'string' ? settings.primaryColor : '';
      if (/^#[0-9a-fA-F]{6}$/.test(color)) {
        const num = parseInt(color.replace('#', ''), 16);
        const clamp = (v: number) => Math.max(0, Math.min(255, v));
        const hover = `#${(
          (clamp((num >> 16) - 32) << 16) |
          (clamp(((num >> 8) & 0xff) - 32) << 8) |
          clamp((num & 0xff) - 32)
        )
          .toString(16)
          .padStart(6, '0')}`;
        document.documentElement.style.setProperty('--color-primary', color);
        document.documentElement.style.setProperty('--color-primary-hover', hover);
      }
      // 固定地址模式（安装时关掉「自动识别访问地址」）：站点地址已同步进 .env 的 NEXTAUTH_URL
      if (saved && typeof saved === 'object' && (saved as { restartRequired?: boolean }).restartRequired) {
        toast('设置已保存 站点地址已同步到 .env 的 NEXTAUTH_URL 重启进程后生效', 'info');
      } else {
        toast('设置已保存');
      }
    } catch (err) {
      toast(err instanceof Error && err.message ? err.message : '保存失败 请稍后重试', 'error');
    }
    setSaving(false);
  }

  // 发件通道测试：先保存当前表单再验证，避免测到旧配置
  async function handleTestSmtp() {
    if (testingSmtp) return;
    setTestingSmtp(true);
    try {
      await handleSave();
      const res = await fetch('/api/console/settings/test-smtp', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      toast(data?.message || (data?.ok ? '发件通道可用' : '发件通道不可用'), data?.ok ? 'success' : 'error');
    } catch {
      toast('发件通道测试失败', 'error');
    }
    setTestingSmtp(false);
  }

  // 短信通道测试：先保存当前表单再发一条测试短信到站长手机号
  async function handleTestSms() {
    if (testingSms) return;
    setTestingSms(true);
    try {
      await handleSave();
      const res = await fetch('/api/console/settings/test-sms', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      toast(data?.message || (data?.ok ? '短信通道可用' : '短信通道不可用'), data?.ok ? 'success' : 'error');
    } catch {
      toast('短信通道测试失败', 'error');
    }
    setTestingSms(false);
  }

  // 病毒扫描连通性测试：同样先保存再探测，避免测到旧配置
  async function handleTestVirusScan() {
    if (testingScan) return;
    setTestingScan(true);
    try {
      await handleSave();
      const res = await fetch('/api/console/settings/test-virus-scan', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      toast(data?.message || (data?.ok ? 'ClamAV 可用' : 'ClamAV 不可用'), data?.ok ? 'success' : 'error');
    } catch {
      toast('ClamAV 测试失败', 'error');
    }
    setTestingScan(false);
  }

  // 存储对账：磁盘文件 vs 附件记录
  async function runStorageAudit() {
    if (storageBusy) return;
    setStorageBusy(true);
    try {
      const res = await fetch('/api/console/storage?limit=20');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || '对账失败');
      const missing = data.summary?.missingCount ?? data.missingFiles?.length ?? 0;
      const untracked = data.summary?.untrackedCount ?? 0;
      const mismatch = data.summary?.sizeMismatchCount ?? 0;
      setStorageReport(
        `磁盘 ${data.disk?.files ?? 0} 个文件 / ${formatBytes(data.disk?.bytes ?? 0)}；` +
          `记录 ${data.records?.total ?? 0} 条（本地 ${data.records?.local ?? 0}，远端 ${data.records?.remote ?? 0}）；` +
          `记录在但文件缺失 ${missing} 个；文件在但无记录 ${untracked} 个 / ${formatBytes(data.summary?.untrackedBytes ?? 0)}；` +
          `大小不一致 ${mismatch} 个 / ${formatBytes(Math.abs(data.summary?.sizeMismatchBytes ?? 0))}`
      );
    } catch (err) {
      setStorageReport(err instanceof Error ? err.message : '对账失败');
    }
    setStorageBusy(false);
  }

  // 重建附件引用索引：重扫文章 / 页面 / 说说 / 评论的 ContentUrl 索引
  async function runRebuildReferences() {
    if (storageBusy) return;
    setStorageBusy(true);
    try {
      const res = await fetch('/api/console/storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rebuild-references' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || '重建引用索引失败');
      setStorageReport(
        `引用索引已重建：文章 ${data.posts ?? 0} 篇、页面 ${data.pages ?? 0} 个、说说 ${data.moments ?? 0} 条、评论 ${data.comments ?? 0} 条`
      );
      toast('引用索引已重建', 'success');
    } catch (err) {
      setStorageReport(err instanceof Error ? err.message : '重建引用索引失败');
      toast('重建引用索引失败', 'error');
    }
    setStorageBusy(false);
  }

  // 迁移本地附件到插件后端：先 dryRun 预览，再执行
  async function runStorageMigrate(dryRun: boolean) {
    if (storageBusy || !migrateProvider) return;
    setStorageBusy(true);
    try {
      const res = await fetch('/api/console/storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: migrateProvider, dryRun, limit: 20 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || '迁移失败');
      const failed = data.failed?.length ?? 0;
      setStorageReport(
        `${dryRun ? '预览' : '已迁移'}：扫描 ${data.scanned ?? 0} 个，` +
          `${dryRun ? '可迁移' : '成功'} ${dryRun ? data.items?.length ?? 0 : data.migrated ?? 0} 个；` +
          `跳过（仍被引用）${data.skippedReferenced ?? 0} 个；文件缺失 ${data.skippedMissing ?? 0} 个；失败 ${failed} 个`
      );
      if (!dryRun) await load();
    } catch (err) {
      setStorageReport(err instanceof Error ? err.message : '迁移失败');
    }
    setStorageBusy(false);
  }

  // ── 搜索引擎验证（JSON：meta name -> 验证码） ──
  const verificationMap: Record<string, string> = (() => {
    try {
      const parsed = JSON.parse(String(settings.siteVerifications || '{}')) as Record<string, unknown>;
      const result: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed || {})) {
        if (typeof value === 'string' && value.trim()) result[key] = value.trim();
      }
      return result;
    } catch {
      return {};
    }
  })();
  const verificationPresetMetas = new Set(SEARCH_ENGINE_VERIFICATIONS.map((item) => item.meta));
  const customVerifications = Object.entries(verificationMap).filter(([meta]) => !verificationPresetMetas.has(meta));
  const normalizedDraftMeta = verificationDraft.meta.trim();
  const canAddVerification =
    /^[A-Za-z0-9_.:-]+$/.test(normalizedDraftMeta) &&
    verificationDraft.content.trim() !== '' &&
    !verificationMap[normalizedDraftMeta];

  function setVerification(meta: string, content: string) {
    const next = { ...verificationMap };
    if (content.trim()) next[meta] = content.trim();
    else delete next[meta];
    set('siteVerifications', JSON.stringify(next));
  }

  function addVerification() {
    if (!canAddVerification) return;
    setVerification(normalizedDraftMeta, verificationDraft.content);
    setVerificationDraft({ meta: '', content: '' });
  }

  // ── 路径重定向（JSON 数组：[{ from, to, type }]） ──
  const pathRedirectRules = parsePathRedirectRules(String(settings.pathRedirectRules ?? ''));

  function writePathRedirectRules(rules: PathRedirectRule[]) {
    set('pathRedirectRules', JSON.stringify(rules));
  }

  function updatePathRedirectRule(index: number, patch: Partial<PathRedirectRule>) {
    writePathRedirectRules(pathRedirectRules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)));
  }

  function addPathRedirectRule() {
    writePathRedirectRules([...pathRedirectRules, { from: '/', to: '', type: 301 }]);
  }

  function removePathRedirectRule(index: number) {
    writePathRedirectRules(pathRedirectRules.filter((_, i) => i !== index));
  }

  // ── 根目录文件验证（JSON 数组：[{ name, content }]） ──
  const verificationFiles: VerificationFileRow[] = (() => {
    try {
      const parsed = JSON.parse(String(settings.siteVerificationFiles || '[]')) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item) => ({ name: String(item.name ?? ''), content: String(item.content ?? '') }));
    } catch {
      return [];
    }
  })();

  function writeVerificationFiles(files: VerificationFileRow[]) {
    set('siteVerificationFiles', JSON.stringify(files));
  }

  function updateVerificationFile(index: number, patch: Partial<VerificationFileRow>) {
    writeVerificationFiles(verificationFiles.map((file, i) => (i === index ? { ...file, ...patch } : file)));
  }

  function addVerificationFile() {
    writeVerificationFiles([...verificationFiles, { name: '', content: '' }]);
  }

  function removeVerificationFile(index: number) {
    writeVerificationFiles(verificationFiles.filter((_, i) => i !== index));
  }

  // ── 社交卡片预览（与真实输出同源：文章封面 → 默认图 → 站点 Logo） ──
  // 已发布文章：进入 SEO 页签时拉一次，用于按真实标题 / 摘要 / 封面生成预览
  useEffect(() => {
    if (activeTab !== 'seo' || previewPosts.length > 0) return;
    let alive = true;
    fetch('/api/posts?status=PUBLISHED&size=20')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !Array.isArray(data?.list)) return;
        const posts = data.list.map((post: Record<string, unknown>) => ({
          slug: String(post.slug ?? ''),
          title: String(post.title ?? ''),
          summary: (post.summary as string | null) ?? null,
          coverImage: (post.coverImage as string | null) ?? null,
        }));
        setPreviewPosts(posts);
        if (posts.length > 0) setPreviewSlug(posts[0].slug);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTab, previewPosts.length]);

  const previewPost = previewPosts.find((post) => post.slug === previewSlug) || previewPosts[0];

  function socialPreviewImage(value: unknown): string {
    return String(previewPost?.coverImage || value || settings.logo || '');
  }

  function socialPreviewHost(): string {
    try {
      return new URL(String(settings.url || '')).hostname;
    } catch {
      return 'example.com';
    }
  }

  /** 预览标题行：右侧可选一篇已发布文章，按它的真实标题 / 摘要 / 封面渲染 */
  function socialPreviewHeader() {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-fg-muted">预览</p>
        {previewPosts.length > 0 ? (
          <Select
            value={previewSlug || previewPosts[0].slug}
            onChange={setPreviewSlug}
            options={previewPosts.map((post) => ({ value: post.slug, label: post.title || post.slug }))}
            ariaLabel="预览文章"
            className="w-full sm:w-64"
          />
        ) : (
          <span className="text-xs text-fg-muted">暂无已发布文章 预览使用站点信息</span>
        )}
      </div>
    );
  }

  // SEO 基本分页：关键词字数（按字符计，未设置时为空串）
  const seoKeywords = String(settings.keywords ?? '').trim();

  const socialPreviewTitle = String(previewPost?.title || settings.title || '站点标题');
  const socialPreviewDescription = String(
    previewPost?.summary || settings.description || '站点描述会显示在分享卡片里'
  );

  function text(key: string, label: string, placeholder?: string) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type="text"
          value={String(settings[key] ?? '')}
          onChange={(e) => set(key, e.target.value)}
          placeholder={placeholder}
          className={inputClass}
        />
      </div>
    );
  }

  // 密钥字段：仅显示是否已设置，留空表示不修改
  function secret(key: string, label: string) {
    const hasFlag = Boolean(settings[`has${key.charAt(0).toUpperCase()}${key.slice(1)}`]);
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type="password"
          value={String(settings[key] ?? '')}
          onChange={(e) => set(key, e.target.value)}
          placeholder={hasFlag ? '已设置 留空不修改' : '未设置'}
          autoComplete="new-password"
          className={inputClass}
        />
      </div>
    );
  }

  function textarea(key: string, label: string, placeholder?: string, hint?: string) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <textarea
          value={String(settings[key] ?? '')}
          onChange={(e) => set(key, e.target.value)}
          placeholder={placeholder}
          rows={3}
          className={`${inputClass} resize-none`}
        />
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
      </div>
    );
  }

  function number(key: string, label: string) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type="number"
          value={settings[key] == null ? '' : String(settings[key])}
          onChange={(e) => set(key, e.target.value === '' ? null : Number(e.target.value))}
          className={inputClass}
        />
      </div>
    );
  }

  function selectField(
    key: string,
    label: string,
    hint: string,
    options: { value: string; label: string }[],
    fallback = 'auto'
  ) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <Select
          value={String(settings[key] ?? fallback)}
          onChange={(next) => set(key, next)}
          options={options}
          ariaLabel={label}
          className="w-full"
        />
        <p className="text-xs text-fg-muted">{hint}</p>
      </div>
    );
  }

  function numberField(key: string, label: string, hint: string, min: number, max: number) {
    const raw = settings[key];
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type="number"
          min={min}
          max={max}
          value={raw == null ? '' : String(raw)}
          onChange={(e) => set(key, Math.min(max, Math.max(min, Number(e.target.value) || min)))}
          className={inputClass}
        />
        <p className="text-xs text-fg-muted">{hint}</p>
      </div>
    );
  }

  function toggleRow(key: string, label: string, hint?: string, onToggle?: (value: boolean) => void) {
    return (
      <label
        key={key}
        className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40"
      >
        <span>
          <span className="block text-sm">{label}</span>
          {hint && <span className="mt-0.5 block text-xs text-fg-muted">{hint}</span>}
        </span>
        <Toggle
          checked={Boolean(settings[key])}
          onChange={(v) => (onToggle ? onToggle(v) : set(key, v))}
          label={label}
        />
      </label>
    );
  }

  // ── 评论配置（嵌套在 commentConfig JSON 中）─────────────────────────────
  const commentConfig = (settings.commentConfig ?? {}) as Record<string, unknown>;
  const captchaConfig = (commentConfig.captcha ?? {}) as Record<string, unknown>;
  const avatarConfig = (commentConfig.avatar ?? {}) as Record<string, unknown>;

  function setComment(patch: Record<string, unknown>) {
    set('commentConfig', { ...commentConfig, ...patch });
  }
  function setCaptcha(patch: Record<string, unknown>) {
    setComment({ captcha: { ...captchaConfig, ...patch } });
  }
  function setAvatar(patch: Record<string, unknown>) {
    setComment({ avatar: { ...avatarConfig, ...patch } });
  }

  function commentToggle(key: string, label: string, hint?: string) {
    return (
      <label
        key={key}
        className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40"
      >
        <span>
          <span className="block text-sm">{label}</span>
          {hint && <span className="mt-0.5 block text-xs text-fg-muted">{hint}</span>}
        </span>
        <Toggle checked={Boolean(commentConfig[key])} onChange={(v) => setComment({ [key]: v })} label={label} />
      </label>
    );
  }

  function commentField(key: string, label: string, hint?: string, type: 'text' | 'number' = 'text') {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type={type}
          value={commentConfig[key] == null ? '' : String(commentConfig[key])}
          onChange={(e) =>
            setComment({ [key]: e.target.value === '' ? '' : type === 'number' ? Number(e.target.value) : e.target.value })
          }
          className={inputClass}
        />
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
      </div>
    );
  }

  // 上传扩展名展示：内置白名单（接口下发）+ 当前输入的自定义后缀实时预览
  const builtinUploadExts = Array.isArray(settings.builtinUploadExts)
    ? (settings.builtinUploadExts as string[])
    : [];
  const customUploadExtsPreview = String(settings.uploadExtraExts ?? '')
    .split(/[,，;；\s]+/)
    .map((item) => item.trim().toLowerCase().replace(/^\.+/, ''))
    .filter(Boolean);

  // 注册默认角色下拉：角色列表由设置接口下发（已排除超级管理员）
  const registerRoleOptions = (
    Array.isArray(settings.registerRoles)
      ? (settings.registerRoles as Array<{ name: string; displayName: string }>)
      : []
  ).map((role) => ({ value: role.name, label: `${role.displayName}（${role.name}）` }));
  const currentDefaultRole = String(settings.defaultRegisterRole ?? 'viewer') || 'viewer';
  if (!registerRoleOptions.some((option) => option.value === currentDefaultRole)) {
    registerRoleOptions.push({ value: currentDefaultRole, label: currentDefaultRole });
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-9 w-48" />
        <div className="skeleton h-10 w-full" />
        <div className="skeleton h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {headerSlot && canEdit &&
        createPortal(
          <button
            type="button"
            onClick={handleSave}
            onPointerMove={handleLiquidMove}
            onPointerLeave={handleLiquidLeave}
            disabled={saving}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span className="hidden sm:inline">{saving ? '保存中' : '保存设置'}</span>
          </button>,
          headerSlot
        )}

      {/* 只读提示：仅「访问设置界面」权限时展示 */}
      {!loading && settings.canEdit === false && (
        <div className="anim-fade-in-up flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-700">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          当前账号只有访问权限 这里的配置都不能修改
        </div>
      )}

      {/* Tab 栏：液态玻璃导航（滑块跟随 + 鼠标反光） */}
      <div
        ref={tabsNavRef}
        onPointerDown={handleTabsPointerDown}
        onPointerMove={handleTabsPointerMove}
        onPointerUp={handleTabsPointerEnd}
        onPointerCancel={handleTabsPointerEnd}
        onClickCapture={handleTabsClickCapture}
        className="glass-tabs anim-fade-in-up"
        style={{ animationDelay: '0.05s' }}
      >
        <span
          aria-hidden="true"
          className={`glass-tabs-indicator ${tabsAnimated ? '' : 'glass-tabs-indicator--instant'}`}
          style={{ width: tabIndicator.width, transform: `translateX(${tabIndicator.left}px)` }}
        />
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            data-tab={key}
            onClick={() => setActiveTab(key)}
            className={`glass-tabs-item ${activeTab === key ? 'is-active' : ''}`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab 内容：无可更改权限时整体只读 */}
      <div key={activeTab} className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 sm:p-6">
        <fieldset disabled={!canEdit} className="m-0 min-w-0 border-0 p-0">
          <div className="space-y-4 stagger">
          {activeTab === 'basic' && (
            <>
              {/* 站点分页：基本 / Markdown / 运维 / 外观 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {SITE_TABS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSiteTab(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      siteTab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {siteTab === 'basic' && (
                <div key="site-basic" className="anim-fade-in space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('title', '站点标题')}
                    {text('subtitle', '站点副标题')}
                  </div>
                  {textarea('description', '站点描述')}
                  {text('url', '站点 URL', 'https://example.com')}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">站点 Logo</label>
                      <ImageInput
                        value={String(settings.logo ?? '')}
                        onChange={(v) => set('logo', v)}
                        directUpload={{ url: '/api/console/site-asset', fields: { type: 'logo' } }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">Favicon</label>
                      <ImageInput
                        value={String(settings.favicon ?? '')}
                        onChange={(v) => set('favicon', v)}
                        directUpload={{ url: '/api/console/site-asset', fields: { type: 'favicon' } }}
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('icp', 'ICP 备案号', '如 京ICP备xxxxxxxx号')}
                    {text('policeRecord', '公安网备案号', '如 京公网安备 11010502030146号')}
                  </div>
                </div>
              )}

              {/* 代码注入：对齐 Halo 的 CodeInjection，粘贴的 HTML 原样插入前台 */}
              {siteTab === 'inject' && (
                <div key="site-inject" className="anim-fade-in space-y-4">
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">代码注入</p>
                      <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                        仅前台页面
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-fg-muted">
                      粘贴的 HTML 原样插入前台 后台与接口页面不受影响 脚本在页面加载后执行 只填写可信代码
                    </p>
                    <div className="mt-3 space-y-4">
                      {[
                        {
                          key: 'codeInjectionGlobalHead',
                          label: '全局 head 标签',
                          hint: '注入到所有前台页面的 head 末尾 适合统计脚本 自定义样式',
                        },
                        {
                          key: 'codeInjectionContentHead',
                          label: '内容页 head 标签',
                          hint: '仅注入到文章页与自定义页面（/blog/:slug、/pages/:slug）',
                        },
                        {
                          key: 'codeInjectionFooter',
                          label: '页脚',
                          hint: '只填文字时按页脚小字居中显示 填了 HTML 标签则整段插入所有前台页面 body 末尾',
                        },
                      ].map((item) => (
                        <div key={item.key} className="space-y-1.5">
                          <label className="text-sm text-fg-muted">{item.label}</label>
                          <HtmlSnippetEditor
                            title={item.label}
                            value={String(settings[item.key] ?? '')}
                            onChange={(v) => set(item.key, v)}
                            readOnly={!canEdit}
                          />
                          <p className="text-xs text-fg-muted">{item.hint}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'seo' && (
            <>
              {/* SEO 分页：基本 / 站点验证 / 社交卡片 / 结构化数据 / 重定向 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {(
                  [
                    { key: 'basic', label: '基本', icon: FileText },
                    { key: 'verify', label: '站点验证', icon: ShieldCheck },
                    { key: 'social', label: '社交卡片', icon: Share2 },
                    { key: 'structured', label: '结构化数据', icon: Braces },
                    { key: 'redirect', label: '重定向', icon: ArrowRightLeft },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSeoTab(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      seoTab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {seoTab === 'basic' && (
                <div key="seo-basic" className="anim-fade-in space-y-4">
                  {/* 概览：只读展示站点标题 关键词字数 站点描述 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium">概览</p>
                      <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                        {settings.seoBlockSpiders === true ? '已屏蔽搜索引擎' : '允许搜索引擎收录'}
                      </span>
                    </div>
                    <dl className="mt-3 divide-y divide-line/70">
                      <div className="flex flex-wrap items-center gap-3 py-2.5">
                        <dt className="w-20 shrink-0 text-xs text-fg-muted">站点标题</dt>
                        <dd className="min-w-0 flex-1 text-sm">
                          {String(settings.title || '') || '未设置站点标题'}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 py-2.5">
                        <dt className="w-20 shrink-0 text-xs text-fg-muted">关键词</dt>
                        <dd className="min-w-0 flex-1 text-sm">
                          {seoKeywords ? `${seoKeywords.length} 字` : '未设置关键词'}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 py-2.5">
                        <dt className="w-20 shrink-0 text-xs text-fg-muted">站点描述</dt>
                        <dd className="min-w-0 flex-1 break-words text-sm text-fg-muted">
                          {String(settings.description || '') || '未设置站点描述'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* 屏蔽搜索引擎：对齐 Halo 的 Block spiders 为所有页面加 noindex */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'seoBlockSpiders',
                      '屏蔽搜索引擎',
                      '为所有页面添加 meta robots noindex 阻止索引 但并非所有搜索引擎都会遵守'
                    )}
                  </div>

                  {/* 站点关键词：沿用 Halo 该字段仅首页输出 主流搜索引擎已不再使用 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">站点关键词</label>
                      <input
                        value={String(settings.keywords ?? '')}
                        onChange={(e) => set('keywords', e.target.value)}
                        placeholder="如 博客 技术 生活 多个关键词用逗号分隔"
                        className={inputClass}
                      />
                      <p className="text-xs text-fg-muted">目前主流搜索引擎已不再使用此字段 通常不建议设置</p>
                    </div>
                  </div>

                </div>
              )}

              {seoTab === 'verify' && (
                <div key="seo-verify" className="anim-fade-in space-y-4">
                  {/* 搜索引擎站点验证：一行一个 meta 标签 支持预设与自定义 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">搜索引擎验证</p>
                        <p className="mt-0.5 text-xs text-fg-muted">填写平台给出的验证码 保存后自动输出对应 meta 标签</p>
                      </div>
                      <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                        {Object.keys(verificationMap).length} 项已配置
                      </span>
                    </div>
                    <ul className="mt-3 divide-y divide-line/70">
                      {SEARCH_ENGINE_VERIFICATIONS.map((engine) => (
                        <li key={engine.meta} className="flex flex-wrap items-center gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm">{engine.label}</p>
                            <p className="mt-0.5 truncate font-mono text-[11px] text-fg-muted">{engine.meta}</p>
                          </div>
                          <input
                            value={verificationMap[engine.meta] ?? ''}
                            onChange={(e) => setVerification(engine.meta, e.target.value)}
                            placeholder="未配置"
                            className={`${inputClass} sm:max-w-[280px]`}
                          />
                        </li>
                      ))}
                      {customVerifications.map(([meta, content]) => (
                        <li key={meta} className="flex flex-wrap items-center gap-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-mono text-sm">{meta}</p>
                            <p className="mt-0.5 text-[11px] text-fg-muted">自定义</p>
                          </div>
                          <input
                            value={content}
                            onChange={(e) => setVerification(meta, e.target.value)}
                            className={`${inputClass} sm:max-w-[280px]`}
                          />
                          <button
                            type="button"
                            onClick={() => setVerification(meta, '')}
                            title="移除"
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 border-t border-line pt-3">
                      <p className="text-xs font-medium">添加自定义验证</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <input
                          value={verificationDraft.meta}
                          onChange={(e) => setVerificationDraft((draft) => ({ ...draft, meta: e.target.value }))}
                          placeholder="meta 名称 如 msvalidate.01"
                          className={`${inputClass} min-w-0 flex-1`}
                        />
                        <input
                          value={verificationDraft.content}
                          onChange={(e) => setVerificationDraft((draft) => ({ ...draft, content: e.target.value }))}
                          placeholder="验证码"
                          className={`${inputClass} min-w-0 flex-1`}
                        />
                        <button
                          type="button"
                          disabled={!canAddVerification}
                          onClick={addVerification}
                          className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" />
                          添加
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 根目录文件验证：按文件名直接返回内容 免去手动上传 HTML 验证文件 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">根目录文件验证</p>
                        <p className="mt-0.5 text-xs text-fg-muted">
                          文件放在站点根路径 例如 /google1234abcd.html 内容按各平台给出的验证串原样填写
                        </p>
                      </div>
                      <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                        {verificationFiles.length} 个文件
                      </span>
                    </div>
                    {verificationFiles.length === 0 && (
                      <p className="mt-3 rounded border border-dashed border-line px-3 py-4 text-center text-xs text-fg-muted">
                        暂无验证文件 点击下方按钮添加
                      </p>
                    )}
                    <ul className="mt-3 space-y-2">
                      {verificationFiles.map((file, index) => (
                        <li
                          key={index}
                          className="grid gap-2 rounded border border-line bg-bg-secondary/40 p-2 transition-all duration-200 hover:border-primary/30 sm:grid-cols-[220px_1fr_36px] sm:items-center"
                        >
                          <input
                            value={file.name}
                            onChange={(e) => updateVerificationFile(index, { name: e.target.value })}
                            placeholder="文件名 如 google1234abcd.html"
                            className={inputClass}
                          />
                          <input
                            value={file.content}
                            onChange={(e) => updateVerificationFile(index, { content: e.target.value })}
                            placeholder="文件内容 如 google-site-verification: google1234abcd.html"
                            className={inputClass}
                          />
                          <button
                            type="button"
                            onClick={() => removeVerificationFile(index)}
                            title="删除文件"
                            className="inline-flex h-9 w-9 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={addVerificationFile}
                        className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                      >
                        <Plus className="h-4 w-4" />
                        添加文件
                      </button>
                      <p className="text-xs text-fg-muted">支持 .html / .xml / .txt 访问地址就是站点根路径加文件名</p>
                    </div>
                  </div>
                </div>
              )}

              {seoTab === 'social' && (
                <div key="seo-social" className="anim-fade-in space-y-4">
                  {/* Open Graph：开关 + 默认图片 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'openGraphEnabled',
                      '开启 Open Graph',
                      '开启之后会自动在每个网页的头部添加 Open Graph 标签'
                    )}
                    {settings.openGraphEnabled !== false && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        <div className="space-y-1.5">
                          <label className="text-sm text-fg-muted">网站图片</label>
                          <ImageInput
                            value={String(settings.openGraphImage ?? '')}
                            onChange={(v) => set('openGraphImage', v)}
                            placeholder="页面没有合适图片时使用 留空回落到站点 Logo"
                          />
                          <p className="text-xs text-fg-muted">建议 1200×630 分享图 页面自带封面时优先用封面</p>
                        </div>
                        <div className="space-y-1.5">
                          {socialPreviewHeader()}
                          <div className="anim-fade-in max-w-md">
                            <OpenGraphPreview
                              title={socialPreviewTitle}
                              description={socialPreviewDescription}
                              image={socialPreviewImage(settings.openGraphImage)}
                              host={socialPreviewHost()}
                              siteName={String(settings.title || '')}
                              favicon={String(settings.favicon || '')}
                              authorName={String(settings.title || '')}
                              authorAvatar={String(settings.logo || '')}
                              platforms={['slack', 'feishu']}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* X（Twitter）卡片：开关 + 卡片类型 + 默认图片 + 创建者 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'twitterCardEnabled',
                      '开启 Twitter 卡片',
                      '开启之后会自动在每个网页的头部添加 Twitter 卡片标签'
                    )}
                    {settings.twitterCardEnabled !== false && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        {selectField(
                          'twitterCardType',
                          '卡片类型',
                          '选择卡片类型会影响卡片的显示样式 摘要显示左侧小图 大图摘要显示通栏大图',
                          [
                            { value: 'summary', label: '摘要' },
                            { value: 'summary_large_image', label: '大图摘要' },
                          ],
                          'summary_large_image'
                        )}
                        <div className="space-y-1.5">
                          <label className="text-sm text-fg-muted">网站图片</label>
                          <ImageInput
                            value={String(settings.twitterImage ?? '')}
                            onChange={(v) => set('twitterImage', v)}
                            placeholder="页面没有合适图片时使用 留空回落到站点 Logo"
                          />
                        </div>
                        {text('twitterCreator', '创建者', '如 @rainynest 留空不输出')}
                        <div className="space-y-1.5">
                          {socialPreviewHeader()}
                          <div className="anim-fade-in max-w-md">
                            <TwitterCardPreview
                              title={socialPreviewTitle}
                              description={socialPreviewDescription}
                              image={socialPreviewImage(settings.twitterImage)}
                              host={socialPreviewHost()}
                              cardType={String(settings.twitterCardType || 'summary_large_image')}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 微信 / QQ 分享：微信走公众号 JS-SDK，QQ 客户端只按页面 meta 抓取 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'wechatShareEnabled',
                      '开启微信分享',
                      '开启后微信内置浏览器打开网页会自动改写分享标题 描述与缩略图'
                    )}
                    {settings.wechatShareEnabled === true && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        {text('wechatAppId', 'AppID', '公众号后台 设置与开发 基本配置 里的 AppID')}
                        {secret('wechatAppSecret', 'AppSecret')}
                        {toggleRow(
                          'wechatShareDebugMode',
                          '调试模式',
                          '开启后微信内打开页面会在顶部弹层显示 wx.config 校验结果 用于确认签名 安全域名与 IP 白名单 验证通过后请关闭'
                        )}
                        <p className="text-xs text-fg-muted">
                          需认证公众号 并在微信后台配置 JS 接口安全域名与 IP 白名单 分享缩略图建议 300×300 以上
                        </p>
                      </div>
                    )}

                    <div className="mt-4 space-y-3 border-t border-line pt-4">
                      {socialPreviewHeader()}
                      <div className="anim-fade-in max-w-md">
                        <OpenGraphPreview
                          title={socialPreviewTitle}
                          description={socialPreviewDescription}
                          image={socialPreviewImage(settings.openGraphImage)}
                          host={socialPreviewHost()}
                          siteName={String(settings.title || '')}
                          favicon={String(settings.favicon || '')}
                          platforms={['wechat', 'qq']}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 企业微信分享：jwxwork agentConfig 服务端签名，分享内容复用 Open Graph 的标题 / 描述 / 图片 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'wecomShareEnabled',
                      '开启企业微信分享',
                      '开启后企业微信内置浏览器打开网页会自动改写分享标题 描述与缩略图'
                    )}
                    {settings.wecomShareEnabled === true && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        {text('wecomCorpId', '企业 ID', '企业微信管理后台 我的企业 企业信息 里的 CorpID')}
                        {text('wecomAgentId', '应用 AgentId', '自建应用详情页的 AgentId 纯数字')}
                        {secret('wecomSecret', '应用 Secret')}
                        <p className="text-xs text-fg-muted">
                          需在企业微信管理后台创建自建应用 并配置可信域名与 IP 白名单
                        </p>
                        <div className="space-y-1.5">
                          {socialPreviewHeader()}
                          <div className="anim-fade-in max-w-md">
                            <OpenGraphPreview
                              title={socialPreviewTitle}
                              description={socialPreviewDescription}
                              image={socialPreviewImage(settings.openGraphImage)}
                              host={socialPreviewHost()}
                              siteName={String(settings.title || '')}
                              favicon={String(settings.favicon || '')}
                              platforms={['wecom']}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 钉钉分享：dd.config 服务端签名，分享内容复用 Open Graph 的标题 / 描述 / 图片 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'dingtalkShareEnabled',
                      '开启钉钉分享',
                      '开启后钉钉容器内打开网页会自动改写分享标题 描述与缩略图'
                    )}
                    {settings.dingtalkShareEnabled === true && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        {text('dingtalkCorpId', '企业 CorpId', '钉钉开放平台 企业内部应用 的 CorpId')}
                        {text('dingtalkAgentId', '应用 AgentId', '应用详情页的 AgentId')}
                        {text('dingtalkAppKey', 'AppKey', '应用凭证里的 AppKey 用于换取 access_token')}
                        {secret('dingtalkAppSecret', 'AppSecret')}
                        <p className="text-xs text-fg-muted">
                          需在钉钉开放平台创建企业内部应用 配置 jsapi 鉴权与服务器出口 IP
                        </p>
                        <div className="space-y-1.5">
                          {socialPreviewHeader()}
                          <div className="anim-fade-in max-w-md">
                            <OpenGraphPreview
                              title={socialPreviewTitle}
                              description={socialPreviewDescription}
                              image={socialPreviewImage(settings.openGraphImage)}
                              host={socialPreviewHost()}
                              siteName={String(settings.title || '')}
                              favicon={String(settings.favicon || '')}
                              platforms={['dingtalk']}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {seoTab === 'structured' && (
                <div key="seo-structured" className="anim-fade-in space-y-4">
                  {/* 结构化数据：总开关 + 发布者实体（未配置时回落站点信息） */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'enableStructuredData',
                      '开启结构化数据',
                      '开启后自动在页面中输出 JSON-LD 帮助搜索引擎理解站点 关闭后全站不再输出'
                    )}
                    {settings.enableStructuredData !== false && (
                      <div className="anim-fade-in mt-4 space-y-4 border-t border-line pt-4">
                        <p className="text-sm font-medium">发布者信息</p>
                        {selectField(
                          'seoPublisherType',
                          '发布者类型',
                          'Organization 适用于公司 组织等 Person 适用于个人博客',
                          [
                            { value: 'Organization', label: '组织 / 机构' },
                            { value: 'Person', label: '个人' },
                          ],
                          'Organization'
                        )}
                        <div className="grid gap-4 sm:grid-cols-2">
                          {text('seoPublisherName', '发布者名称', '留空使用站点标题')}
                          {text('seoPublisherUrl', '发布者链接', '留空使用站点 URL')}
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-sm text-fg-muted">发布者 Logo / 头像</label>
                          <ImageInput
                            value={String(settings.seoPublisherLogo ?? '')}
                            onChange={(v) => set('seoPublisherLogo', v)}
                            placeholder="留空使用站点 Logo"
                          />
                          <p className="text-xs text-fg-muted">建议高清正方形图片 组织用 Logo 个人用头像</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {seoTab === 'redirect' && (
                <div key="seo-redirect" className="anim-fade-in space-y-4">
                  {/* 路径重定向：死链跳转规则（对齐 Halo SEO 插件的重定向管理） */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'pathRedirectEnabled',
                      '开启重定向',
                      '对网站里的死链做重定向 可提升搜索引擎收录 只对页面请求生效 接口与后台不跳转'
                    )}
                    {settings.pathRedirectEnabled === true && (
                      <div className="anim-fade-in mt-4 space-y-3 border-t border-line pt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium">重定向列表</p>
                          <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                            {pathRedirectRules.length} 条
                          </span>
                        </div>
                        {pathRedirectRules.length === 0 && (
                          <p className="rounded border border-dashed border-line px-3 py-4 text-center text-xs text-fg-muted">
                            暂无规则 点击下方按钮添加
                          </p>
                        )}
                        <ul className="space-y-2">
                          {pathRedirectRules.map((rule, index) => (
                            <li
                              key={index}
                              className="grid gap-2 rounded border border-line bg-bg-secondary/40 p-2 transition-all duration-200 hover:border-primary/30 sm:grid-cols-[1fr_1fr_128px_36px] sm:items-center"
                            >
                              <input
                                value={rule.from}
                                onChange={(e) => updatePathRedirectRule(index, { from: e.target.value })}
                                placeholder="重定向来源 如 /old/**"
                                className={inputClass}
                              />
                              <input
                                value={rule.to}
                                onChange={(e) => updatePathRedirectRule(index, { to: e.target.value })}
                                placeholder="目标地址 如 /blog 或 https://..."
                                className={inputClass}
                              />
                              <Select
                                value={String(rule.type)}
                                onChange={(next) => updatePathRedirectRule(index, { type: Number(next) })}
                                options={[
                                  { value: '301', label: '301 永久' },
                                  { value: '302', label: '302 临时' },
                                  { value: '303', label: '303' },
                                  { value: '307', label: '307' },
                                  { value: '308', label: '308' },
                                ]}
                                ariaLabel="重定向类型"
                                className="w-full"
                              />
                              <button
                                type="button"
                                onClick={() => removePathRedirectRule(index)}
                                title="删除规则"
                                className="inline-flex h-9 w-9 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </li>
                          ))}
                        </ul>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={addPathRedirectRule}
                            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                          >
                            <Plus className="h-4 w-4" />
                            添加规则
                          </button>
                          <p className="text-xs text-fg-muted">来源支持 /old/* 与 /old/** 通配</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 规范域名重定向：命中列表的域名 301 到站点 URL 的主域名 */}
                  <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                    {toggleRow(
                      'siteRedirectEnabled',
                      '开启域名重定向',
                      '开启后访问下列域名会 301 跳转到「站点」里配置的站点 URL 主域名'
                    )}
                    {settings.siteRedirectEnabled === true && (
                      <div className="anim-fade-in mt-4 space-y-4 border-t border-line pt-4">
                        <div className="space-y-1.5">
                          <label className="text-sm text-fg-muted">需要重定向的域名</label>
                          <textarea
                            value={String(settings.siteRedirectHosts ?? '')}
                            onChange={(e) => set('siteRedirectHosts', e.target.value)}
                            rows={4}
                            placeholder={'www.example.com\nold-domain.com'}
                            className={`${inputClass} resize-none`}
                          />
                          <p className="text-xs text-fg-muted">
                            每行一个 支持 *.example.com 留空表示除主域名外全部跳到主域名 接口与静态资源不跳转
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'user' && (
            <>
              {/* 用户分页：注册 / 人机验证 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {(
                  [
                    { key: 'register', label: '注册', icon: UserRound },
                    { key: 'login', label: '登录', icon: KeyRound },
                    { key: 'captcha', label: '人机验证', icon: ShieldCheck },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setUserTab(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      userTab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {userTab === 'register' && (
                <div key="user-register" className="anim-fade-in space-y-4">
                  <p className="text-sm font-medium">注册</p>
                  {toggleRow('allowRegister', '开放注册', '允许访客注册账号 关闭后注册页面与注册接口同时拒绝')}
                  {toggleRow(
                    'registerRequireEmail',
                    '注册需验证邮箱',
                    '注册时必须填写邮箱并完成邮箱验证码校验 需先在通知里开启并配置邮件通道 通道未配置时注册会被直接拒绝'
                  )}
                  {toggleRow(
                    'registerRequirePhone',
                    '注册需手机验证',
                    '注册时必须填写手机号并完成短信验证码校验 需先在通知里开启并配置短信通道 通道未配置时注册会被直接拒绝'
                  )}

                  <div className="space-y-1.5">
                    <label className="text-sm text-fg-muted">允许注册的邮箱域名</label>
                    <textarea
                      value={String(settings.allowedEmailDomains ?? '')}
                      onChange={(e) => set('allowedEmailDomains', e.target.value)}
                      rows={3}
                      placeholder={'qq.com\n163.com\ngmail.com'}
                      className={`${inputClass} resize-none`}
                    />
                    <p className="text-xs text-fg-muted">
                      留空表示不限制 每行一个或用逗号分隔 不区分大小写 注册邮箱必须匹配其中之一
                    </p>
                  </div>
                  {toggleRow(
                    'qqEmailDigitsOnly',
                    'QQ 邮箱仅允许纯数字',
                    '开启后 @qq.com 邮箱前缀必须为纯数字 QQ 号 否则注册与发送注册验证码都会被拒绝'
                  )}
                  {toggleRow(
                    'blockEmailPlusAlias',
                    '禁止 Gmail/Outlook 的 + 别名',
                    '拒绝 gmail.com googlemail.com outlook.com hotmail.com live.com msn.com 中包含 + 的别名邮箱'
                  )}
                  {toggleRow(
                    'blockGmailDotAlias',
                    '禁止 Gmail 点号变体',
                    '拒绝 gmail.com 与 googlemail.com 前缀包含点号的邮箱 防止用点号变体重复注册'
                  )}

                  <p className="pt-2 text-sm font-medium">未完成验证的账号</p>
                  {selectField(
                    'unverifiedRestriction',
                    '未完成验证限制',
                    '开启邮箱或手机验证后 对尚未完成对应验证的账号生效 站长与超级管理员不受限制',
                    UNVERIFIED_RESTRICTIONS,
                    'none'
                  )}

                  <p className="pt-2 text-sm font-medium">账号</p>
                  {selectField(
                    'defaultRegisterRole',
                    '默认角色',
                    '新注册用户自动获得的角色 找不到时会回退为访客',
                    registerRoleOptions,
                    'viewer'
                  )}

                  <div className="space-y-1.5">
                    <label className="text-sm text-fg-muted">保留用户名与显示名称</label>
                    <textarea
                      value={String(settings.reservedUsernames ?? '')}
                      onChange={(e) => set('reservedUsernames', e.target.value)}
                      rows={5}
                      placeholder={'admin\nroot\nsystem'}
                      className={`${inputClass} resize-none`}
                    />
                    <p className="text-xs text-fg-muted">
                      每行一个或用逗号分隔 不区分大小写 注册时用户名与显示名称都禁止使用
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-sm text-fg-muted">用户名历史保留天数</label>
                    <input
                      type="number"
                      min={0}
                      max={3650}
                      value={settings.usernameHistoryKeepDays == null ? '' : String(settings.usernameHistoryKeepDays)}
                      onChange={(e) => set('usernameHistoryKeepDays', e.target.value === '' ? null : Number(e.target.value))}
                      className={inputClass}
                    />
                    <p className="text-xs text-fg-muted">改名后旧用户名保留的天数 过期后可由他人注册 0 表示永久保留</p>
                  </div>

                  <p className="pt-2 text-sm font-medium">注册协议</p>
                  {toggleRow('registerAgreementEnabled', '注册时需同意协议', '开启后注册页必须勾选同意协议才能提交 接口同样校验')}
                  {settings.registerAgreementEnabled === true && (
                    <>
                      {text('registerAgreementTitle', '协议标题', '如 用户协议')}
                      <div className="space-y-1.5">
                        <label className="text-sm text-fg-muted">协议内容</label>
                        <textarea
                          value={String(settings.registerAgreementContent ?? '')}
                          onChange={(e) => set('registerAgreementContent', e.target.value)}
                          rows={8}
                          placeholder="填写协议正文 注册页点击协议标题可查看内容"
                          className={`${inputClass} resize-y`}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {userTab === 'login' && (
                <div key="user-login" className="anim-fade-in space-y-4">
                  <p className="text-sm font-medium">登录与安全</p>
                  {numberField(
                    'rememberMeDays',
                    '记住登录天数',
                    '登录页勾选「记住账户」后保持登录状态的有效天数 未勾选时关闭浏览器即退出（服务端 24 小时后强制失效）',
                    1,
                    365
                  )}
                  {numberField(
                    'loginLockMinutes',
                    '登录失败锁定时长（分钟）',
                    '同一账号连续 5 次登录失败后锁定的时长 锁定期间即使密码正确也无法登录 其他登录方式共享该锁定状态',
                    1,
                    1440
                  )}
                  {toggleRow(
                    'loginTwoFactorEnabled',
                    '登录双重验证',
                    '全站二次验证总开关 开启后密码 LDAP 插件登录与第三方 OAuth 登录成功后需再完成二次验证'
                  )}
                  <p className="rounded border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
                    通行密钥 验证器 邮箱验证码 短信验证码与其他登录方式的开关在「用户 → 身份认证」页配置
                    各插件登录方式与第三方 OAuth 登录方式还可在各自设置页单独关闭二次验证（默认开启）
                  </p>
                </div>
              )}

              {userTab === 'captcha' && (
                <div key="user-captcha" className="anim-fade-in space-y-4">
                  <p className="text-sm font-medium">认证人机验证</p>
                  {toggleRow('loginCaptchaEnabled', '登录需要人机验证', '密码登录与发送登录验证码前需要完成人机验证 受总开关约束 总开关关闭或未配置验证方式时直接放行')}
                  {toggleRow('registerCaptchaEnabled', '注册需要人机验证', '注册提交与发送注册验证码前需要完成人机验证 受总开关约束 总开关关闭或未配置验证方式时直接放行')}
                  {toggleRow('forgotPasswordCaptchaEnabled', '忘记密码需要人机验证', '发送重置密码验证码前需要完成人机验证 受总开关约束 总开关关闭或未配置验证方式时直接放行')}
                  {toggleRow('banAppealCaptchaEnabled', '封禁申诉需要人机验证', '被封禁的访客提交申诉前需要完成人机验证 受总开关约束 总开关关闭时直接放行')}
                </div>
              )}
            </>
          )}

          {activeTab === 'links' && (
            <>
              {/* 友链分页：基本 / 申请 / 检测 / 订阅 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {(
                  [
                    { key: 'basic', label: '基本', icon: Globe },
                    { key: 'apply', label: '申请', icon: Send },
                    { key: 'notify', label: '通知', icon: Mail },
                    { key: 'verify', label: '检测', icon: ShieldCheck },
                    { key: 'rss', label: '订阅', icon: Rss },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setLinkTab(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      linkTab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {linkTab === 'basic' && (
                <>
                  {text('linkPageTitle', '友链页标题', '前台 /links 页面的标题')}
                  {text('linkPageSubtitle', '友链页副标题', '显示在标题下方 留空则不显示')}
                  {toggleRow('linkCommentsEnabled', '显示友链评论区', '关闭后前台友链页隐藏留言区 提交接口同时拒绝')}

                  <div className="space-y-2 rounded-lg border border-line bg-bg-secondary/40 p-3">
                    <p className="text-sm font-medium">相关入口</p>
                    <p className="text-xs text-fg-muted">
                      友链分组、排序、批量导入、申请审核、订阅动态都在「友链管理」里操作
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      <a
                        href="/console/links"
                        className="rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                      >
                        友链管理
                      </a>
                      <a
                        href="/console/feeds"
                        className="rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                      >
                        订阅动态
                      </a>
                      <a
                        href="/links"
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                      >
                        查看前台友链页
                      </a>
                    </div>
                  </div>
                </>
              )}

              {linkTab === 'apply' && (
                <>
                  {toggleRow('linkApplicationEnabled', '允许访客申请友链', '关闭后前台隐藏申请入口 提交接口同时拒绝')}
                  {settings.linkApplicationEnabled === true && (
                    <>
                      {selectField('linkApplyMode', '申请入口形式', '单独页面=点「申请友链」进入独立申请页 按钮弹窗=在当前页弹出申请卡片 并额外显示「申请要求」按钮', [
                        { value: 'page', label: '单独页面' },
                        { value: 'modal', label: '按钮弹窗' },
                      ])}
                      <p className="pt-2 text-sm font-medium">提交</p>
                      {toggleRow('linkSelfSubmissionEnabled', '允许访客自助提交', '关闭后仅管理员可添加友链 访客申请接口一并拒绝')}
                      {toggleRow(
                        'linkApplyRequireLogin',
                        '申请需要登录',
                        '开启后未登录访客只看到登录入口 登录用户免填写邮箱与短信验证码',
                        (v) => {
                          set('linkApplyRequireLogin', v);
                          if (v) {
                            set('linkApplyRequireContact', false);
                            set('linkApplyAutoCreateAccount', false);
                          }
                        }
                      )}
                      {toggleRow(
                        'linkApplyRequireContact',
                        '申请需要验证联系方式',
                        '开启后所有申请人（含已登录）都要完成联系方式验证码 优先邮箱验证码 其次短信验证码 对应字段设为「不显示」或通道未配置时该方式不启用 与「申请需要登录」互斥',
                        (v) => {
                          set('linkApplyRequireContact', v);
                          if (v) set('linkApplyRequireLogin', false);
                          // 自动建号跟随联系方式验证：开启时一并打开 关闭时一并关闭
                          set('linkApplyAutoCreateAccount', v);
                        }
                      )}
                      {toggleRow('linkApplyCaptchaEnabled', '友链申请人机验证', '受「安全验证」总开关约束 总开关关闭时此开关不生效')}
                      <label
                        className={`flex items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 ${
                          settings.linkApplyRequireContact === true
                            ? 'cursor-pointer hover:border-primary/40'
                            : 'cursor-not-allowed opacity-60'
                        }`}
                      >
                        <span>
                          <span className="block text-sm">审核通过自动建号</span>
                          <span className="mt-0.5 block text-xs text-fg-muted">
                            {settings.linkApplyRequireContact === true
                              ? '申请人没有账号时 用已验证的联系邮箱自动创建账号 并邮件发送账号与初始密码 可在这里单独关闭'
                              : '跟随「申请需要验证联系方式」 该开关关闭时不建号'}
                          </span>
                        </span>
                        <Toggle
                          checked={settings.linkApplyRequireContact === true && settings.linkApplyAutoCreateAccount === true}
                          onChange={(v) => set('linkApplyAutoCreateAccount', v)}
                          disabled={settings.linkApplyRequireContact !== true}
                          label="审核通过自动建号"
                        />
                      </label>
                      {toggleRow(
                        'linkApplyEmailPolicy',
                        '申请邮箱遵守注册邮箱策略',
                        '开启后 QQ 邮箱仅允许纯数字 QQ 号 禁止 Gmail/Outlook 的 + 别名 禁止 Gmail 点号变体 与注册、发送验证码使用同一套规则'
                      )}
                      {numberField('linkApplicationCapacity', '待审核申请上限', '达到上限后暂停接收新申请 用于防止灌水', 1, 10000)}
                      {toggleRow('linkCommentApplyEnabled', '从评论中识别申请', '访客评论包含站外链接时 自动生成一条待审核申请')}

                      <p className="pt-2 text-sm font-medium">申请条款</p>
                      {toggleRow(
                        'linkApplyTermsEnabled',
                        '申请前展示条款',
                        '开启并在下方填写条款后 前台申请表单先被条款覆盖 看完并同意才显示表单 条款留空时直接显示表单'
                      )}
                      {settings.linkApplyTermsEnabled === true && (
                        <div className="space-y-1.5">
                          <label className="text-sm text-fg-muted">条款内容</label>
                          <textarea
                            value={String(settings.linkApplyTerms ?? '')}
                            onChange={(e) => set('linkApplyTerms', e.target.value)}
                            rows={10}
                            placeholder="填写申请条款 支持 Markdown 与 HTML 例如 - 只接受原创内容站点"
                            className={`${inputClass} resize-y`}
                          />
                          <p className="text-xs text-fg-muted">
                            支持 Markdown 语法与 HTML 标签 前台按渲染结果展示 段落之间空一行
                          </p>
                          <p className="text-xs text-fg-muted">
                            可用变量：{'{站点名称}'} {'{站点地址}'} {'{友链页}'} {'{站长邮箱}'}
                            站长邮箱取「站长」账号的邮箱 未设置时回退站点联系邮箱
                          </p>
                        </div>
                      )}

                      <p className="pt-2 text-sm font-medium">申请表单字段</p>
                      <p className="text-xs text-fg-muted">站点名称与站点地址固定必填 其余字段可单独控制是否显示与必填</p>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {selectField('linkApplyLogoField', '站点图标', '申请时填写 Logo 地址', APPLY_FIELD_MODES)}
                        {selectField('linkApplyEmailField', '联系方式', '申请人的邮箱 审核通过后写入友链联系方式 设为「不显示」时不会用邮箱验证码', APPLY_FIELD_MODES)}
                        {selectField(
                          'linkApplyPhoneField',
                          '手机号',
                          '申请人手机号 同样写入联系方式 设为「不显示」时不会用短信验证码',
                          APPLY_FIELD_MODES
                        )}
                        {selectField('linkApplyDescriptionField', '描述', '一句话介绍站点', APPLY_FIELD_MODES)}
                        {selectField('linkApplyFeedField', '订阅地址', '通过后自动写入该友链的 RSS 地址', APPLY_FIELD_MODES)}
                        {selectField('linkApplyBacklinkField', '友链页面', '申请人放置本站链接的页面 审核通过后写入反链检测页 与站点地址互不影响', APPLY_FIELD_MODES)}
                      </div>
                    </>
                  )}
                </>
              )}

              {linkTab === 'notify' && (
                <>
                  {toggleRow('linkApplicationNotify', '申请时通知站长', '提交成功后向站长邮箱与手机发送提醒 需在通知里开启对应通道')}
                  {toggleRow('linkNotifyApplicantOnApprove', '通过时通知申请人', '审核通过后给申请人的邮箱与手机发送通知')}
                  {toggleRow('linkNotifyApplicantOnReject', '拒绝时通知申请人', '审核拒绝后给申请人发送通知 可附带拒绝理由')}
                  <p className="rounded border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
                    这里只控制友链相关通知是否发送 邮件与短信通道在「通知」页配置 模板在「通知记录 → 邮件模板」里修改
                  </p>
                </>
              )}

              {linkTab === 'verify' && (
                <>
                  {toggleRow('linkVerifyEnabled', '启用定时检测', '关闭后只能在友链管理里手动检测')}
                  {settings.linkVerifyEnabled === true && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {numberField('linkVerifyIntervalHours', '检测间隔（小时）', '同一条链接两次检测的最小间隔', 1, 720)}
                        {numberField('linkVerifyMaxPerRun', '每轮最多检测数', '单次任务处理的链接上限', 1, 500)}
                      </div>
                      {toggleRow('linkVerifyCheckReachable', '检测站点可达性', '抓取友链站点判断是否可访问 关闭后只做反链检测')}
                      {toggleRow('linkVerifyCheckBacklink', '同时检测反链', '抓取对方友链页 判断是否链接回本站')}
                      {settings.linkVerifyCheckBacklink === true && (
                        <>
                          {text('linkBacklinkSiteUrl', '反链比对地址', '留空则用站点地址 如 https://rainzt.cn')}
                          <p className="text-xs leading-relaxed text-fg-muted">
                            对方页面里出现这个地址才判定为反链 本地开发时站点地址是 localhost 对方永远不可能链接它
                            这里填线上域名 否则反链结果永远是无反链
                          </p>
                        </>
                      )}
                    </>
                  )}
                  {toggleRow('linkVerifyDiscoverBacklink', '自动寻找友链页', '没填友链页或原页面失效时 在对方站点寻找并写入反链检测页')}
                  {settings.linkVerifyDiscoverBacklink === true &&
                    textarea(
                      'linkDiscoverPaths',
                      '候选路径',
                      '/links\n/friends\n一行一个 也可以填完整地址',
                      '自动寻找时按顺序尝试这些路径 内置默认值已列出 可增删 留空则只从对方首页里找友链页链接'
                    )}
                </>
              )}

              {linkTab === 'rss' && (
                <>
                  {toggleRow('linkRssEnabled', '自动抓取订阅', '链接未填订阅地址时 自动从站点发现 RSS')}
                  {settings.linkRssEnabled === true && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {numberField('linkRssIntervalHours', '抓取间隔（小时）', '同一条链接两次抓取的最小间隔', 1, 720)}
                        {numberField('linkRssMaxPerRun', '每轮最多抓取数', '单次任务处理的链接上限', 1, 500)}
                      </div>
                      {textarea(
                        'linkFeedDiscoverPaths',
                        '候选路径',
                        '/feed\n/rss.xml\n一行一个 也可以填完整地址',
                        '未填订阅地址时先看对方首页有没有声明订阅 没有就按顺序尝试这些路径 留空则只从首页里找'
                      )}
                    </>
                  )}
                  {toggleRow('linkRssPublic', '公开订阅动态', '开启后匿名访问者可读取已抓取的 RSS 条目')}
                </>
              )}
            </>
          )}

          {activeTab === 'comment' && (
            <>
              {/* 评论分页：基本 / 编辑器 / 验证码 / 头像 / 通知 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {(
                  [
                    { key: 'basic', label: '基本', icon: Globe },
                    { key: 'editor', label: '编辑器', icon: MessageSquare },
                    { key: 'captcha', label: '验证码', icon: ShieldCheck },
                    { key: 'avatar', label: '头像', icon: UserRound },
                    { key: 'notify', label: '通知', icon: Mail },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setCommentTab(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      commentTab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {commentTab === 'basic' && (
                <div key="comment-basic" className="anim-fade-in space-y-4">
              <p className="text-sm font-medium">基础</p>
              {toggleRow('commentsEnabled', '开启评论功能', '全站总开关 关闭后前台只读展示历史评论 发表评论 评论验证码与评论图片上传接口同时拒绝')}
              {toggleRow('commentModeration', '评论先审后发', '新评论需审核通过后展示 超级管理员发言免审')}
              {commentToggle('allowAnonymous', '允许匿名评论', '未登录访客填写昵称与邮箱即可评论')}
              <div className="grid gap-4 sm:grid-cols-3">
                {commentField('pageSize', '评论每页条数', undefined, 'number')}
                {commentField('replyPageSize', '回复每页条数', undefined, 'number')}
                {commentField('preloadReplyCount', '默认展开回复条数', undefined, 'number')}
              </div>
              {commentToggle('loadReplies', '默认展开回复', '关闭后需手动点击查看回复')}
              {commentToggle('showUa', '显示评论者设备信息')}
              {commentToggle('showIpLocation', '显示 IP 属地', '使用离线 ip2region 解析 仅展示 不删除已存数据')}
              {commentToggle('enableSse', '实时评论推送', '通过 SSE 实时同步新评论 关闭后需刷新页面才能看到更新')}
              {commentToggle('enablePrivate', '支持私密评论和回复', '私密评论仅作者与管理员可见')}
              {commentToggle('showPrivateBadge', '显示私密状态标识')}

                </div>
              )}

              {commentTab === 'editor' && (
                <div key="comment-editor" className="anim-fade-in space-y-4">
              <p className="text-sm font-medium">编辑器</p>
              {commentToggle('enableEmoji', '启用表情选择器')}
              {commentField('placeholder', '评论框占位符', '留空使用默认文案')}
              {commentToggle('enableUpload', '启用图片上传', '仅支持 JPEG / PNG / GIF / WebP / AVIF')}
              {Boolean(commentConfig.enableUpload) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {commentToggle('uploadAnonymous', '允许匿名用户上传')}
                  {commentField('uploadMaxSize', '单图大小上限 MiB', undefined, 'number')}
                </div>
              )}

                </div>
              )}

              {commentTab === 'captcha' && (
                <div key="comment-captcha" className="anim-fade-in space-y-4">
              <p className="text-sm font-medium">验证码</p>
              {toggleRow('commentCaptchaEnabled', '评论启用人机验证', '受「安全验证」总开关约束 关闭后评论提交不再校验')}
              {settings.captchaEnabled !== false && settings.commentCaptchaEnabled !== false && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-sm text-fg-muted">需要验证码的用户</label>
                    <Select
                      value={String(captchaConfig.audience ?? 'ANONYMOUS')}
                      onChange={(v) => setCaptcha({ audience: v })}
                      options={[
                        { value: 'ALL', label: '所有用户' },
                        { value: 'ANONYMOUS', label: '匿名用户' },
                        { value: 'ROLES', label: '按角色选择' },
                      ]}
                      ariaLabel="需要验证码的用户"
                      className="w-full"
                    />
                  </div>
                  {captchaConfig.audience === 'ROLES' && (
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">角色名称</label>
                      <input
                        type="text"
                        value={Array.isArray(captchaConfig.roles) ? (captchaConfig.roles as string[]).join(', ') : ''}
                        onChange={(e) =>
                          setCaptcha({
                            roles: e.target.value
                              .split(',')
                              .map((v) => v.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="多个角色用英文逗号分隔"
                        className={inputClass}
                      />
                      <p className="text-xs text-fg-muted">拥有任一所选角色的用户提交时需要验证码</p>
                    </div>
                  )}
                </>
              )}
              <p className="text-xs text-fg-muted">
                验证码方式 长度 大小写与密钥统一在「安全验证」里配置 评论区只保留受众规则
              </p>

                </div>
              )}

              {commentTab === 'avatar' && (
                <div key="comment-avatar" className="anim-fade-in space-y-4">
              <p className="text-sm font-medium">头像</p>
              <label className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40">
                <span>
                  <span className="block text-sm">启用第三方头像</span>
                  <span className="mt-0.5 block text-xs text-fg-muted">无站内头像时按策略回退 Gravatar 或自定义服务</span>
                </span>
                <Toggle
                  checked={Boolean(avatarConfig.enable)}
                  onChange={(v) => setAvatar({ enable: v })}
                  label="启用第三方头像"
                />
              </label>
              {/* QQ 邮箱头像：独立开关 不受上方第三方头像服务影响 */}
              <label className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40">
                <span>
                  <span className="block text-sm">使用 QQ 邮箱头像</span>
                  <span className="mt-0.5 block text-xs text-fg-muted">
                    邮箱为 QQ 号开头且未设置站内头像时 自动取 QQ 头像
                  </span>
                </span>
                <Toggle
                  checked={Boolean(avatarConfig.qqAvatar)}
                  onChange={(v) => setAvatar({ qqAvatar: v })}
                  label="使用 QQ 邮箱头像"
                />
              </label>
              {Boolean(avatarConfig.enable) && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">头像服务</label>
                      <Select
                        value={
                          avatarConfig.provider === 'custom'
                            ? 'custom'
                            : String(avatarConfig.mirror ?? '').includes('gravatar.com')
                              ? 'gravatar'
                              : 'cravatar'
                        }
                        onChange={(v) => {
                          if (v === 'gravatar') setAvatar({ provider: 'gravatar', mirror: 'https://www.gravatar.com' });
                          else if (v === 'cravatar') setAvatar({ provider: 'gravatar', mirror: 'https://cravatar.cn' });
                          else setAvatar({ provider: 'custom', mirror: '' });
                        }}
                        options={[
                          { value: 'cravatar', label: '中国 Cravatar 镜像' },
                          { value: 'gravatar', label: '官方 Gravatar' },
                          { value: 'custom', label: '自定义头像服务' },
                        ]}
                        ariaLabel="头像服务"
                        className="w-full"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-sm text-fg-muted">头像策略</label>
                      <Select
                        value={String(avatarConfig.policy ?? 'anonymousUser')}
                        onChange={(v) => setAvatar({ policy: v })}
                        options={[
                          { value: 'anonymousUser', label: '仅匿名用户' },
                          { value: 'allUser', label: '所有用户' },
                          { value: 'noAvatarUser', label: '匿名与无头像用户' },
                        ]}
                        ariaLabel="头像策略"
                        className="w-full"
                      />
                    </div>
                  </div>
                  {avatarConfig.provider === 'custom' && (
                    <>
                      <div className="space-y-1.5">
                        <label className="text-sm text-fg-muted">头像服务地址</label>
                        <input
                          type="text"
                          value={String(avatarConfig.mirror ?? '')}
                          onChange={(e) => setAvatar({ mirror: e.target.value })}
                          placeholder="https://avatar.example.com/{hash}"
                          className={inputClass}
                        />
                        <p className="text-xs text-fg-muted">
                          地址里可直接写 {"{hash}"} 或 {"{seed}"} 占位符
                        </p>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-sm text-fg-muted">参数模板</label>
                        <input
                          type="text"
                          value={String(avatarConfig.params ?? '')}
                          onChange={(e) => setAvatar({ params: e.target.value })}
                          placeholder="email={seed}&size=96"
                          className={inputClass}
                        />
                        <p className="text-xs text-fg-muted">
                          按接口实际参数名填写 会自动拼到地址后面 {"{seed}"} 为邮箱原文 {"{hash}"} 为邮箱 MD5 留空则不加参数
                        </p>
                      </div>
                    </>
                  )}
                </>
              )}
                </div>
              )}

              {commentTab === 'notify' && (
                <div key="comment-notify" className="anim-fade-in space-y-4">
                  <p className="text-sm font-medium">通知</p>
                  {commentToggle('notifyEnabled', '发送评论通知', '总开关 关闭后下面的细分通知一律不再发送')}
                  {Boolean(commentConfig.notifyEnabled) && (
                    <>
                      {commentToggle('notifyAdminNew', '新评论提醒站长', '有新评论时向站长邮箱与手机发送提醒')}
                      {commentToggle(
                        'notifyPostAuthor',
                        '新评论通知作者',
                        '文章或页面的作者收到新评论提醒 与站长或评论者本人重复时自动跳过'
                      )}
                      {commentToggle('notifyReply', '回复通知被回复者', '收到回复时通知对方 对方关闭回复通知时跳过')}
                      {commentToggle('notifyApproved', '审核通过通知作者', '评论审核通过后通知评论作者')}
                      {commentToggle(
                        'allowNotificationToggle',
                        '允许评论者关闭回复通知',
                        '关闭后评论表单不再显示通知选项 所有回复都会通知'
                      )}
                    </>
                  )}
                  <p className="rounded border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
                    这里只控制是否发送 邮件与短信通道本身在「通知」页配置 模板在「通知记录 → 邮件模板」里修改
                  </p>
                </div>
              )}
            </>
          )}

          {activeTab === 'guestbook' && (
            <>
              <p className="text-sm font-medium">留言板</p>
              {toggleRow('guestbookEnabled', '开启留言板', '关闭后前台 /guestbook 显示关闭提示 提交与删除接口同时拒绝')}
              {toggleRow('guestbookAllowAnonymous', '允许匿名留言', '关闭后未登录访客只能浏览 提交接口返回 401 登录用户不受影响')}
              {toggleRow('guestbookModeration', '留言先审后发', '新留言需审核通过后展示 超级管理员留言免审')}
              {toggleRow('guestbookCaptchaEnabled', '留言启用人机验证', '受「安全验证」总开关约束 关闭后留言提交不再校验')}
              <div className="grid gap-4 sm:grid-cols-2">
                {text('guestbookPageTitle', '留言板标题', '前台 /guestbook 页面的标题')}
                {text('guestbookPageSubtitle', '留言板副标题', '显示在标题下方 留空则不显示')}
              </div>
              <p className="rounded border border-line bg-bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-fg-muted">
                留言板独立于评论系统 使用单独的数据表与接口 后台管理入口在「内容 → 留言板」
              </p>
            </>
          )}

          {activeTab === 'basic' && siteTab === 'markdown' && (
            <div key="site-markdown" className="anim-fade-in space-y-4">
              {/* 仅保留渲染内核实际生效的开关 其余语法能力由 Momark 内核默认处理 */}
              {toggleRow('enableWikiLink', '启用 WikiLink 语法', '支持 [[页面名]] 双链')}
              {toggleRow('enableEmailProtection', '邮箱地址防爬保护')}
            </div>
          )}

          {activeTab === 'smtp' && (
            <>
              {/* 通知分页：邮件 / 短信 各自独立配置 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {(
                  [
                    { key: 'mail', label: '邮件', icon: Mail },
                    { key: 'sms', label: '短信', icon: Smartphone },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setNotifyChannel(item.key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      notifyChannel === item.key
                        ? 'bg-bg text-primary shadow-sm'
                        : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </button>
                ))}
              </div>

              {notifyChannel === 'mail' && (
            <>
              {toggleRow('mailEnabled', '邮件通知', '关闭后系统不再发送任何邮件 验证码 评论与友链通知都会跳过')}

              {settings.mailEnabled !== false && (
                <>
                  <p className="pt-2 text-sm font-medium">发件箱</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {selectField('mailProvider', '发件箱类型', 'SMTP 服务器或云厂商发信接口 决定系统邮件走哪条通道', MAIL_PROVIDERS, 'smtp')}
                    {text('mailFromName', '发件人名称', '收件箱里显示的名称 如 雨天小站 留空只显示邮箱地址')}
                  </div>

              {mailChannel === 'smtp' && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('smtpHost', 'SMTP 服务器', 'smtp.example.com')}
                    {number('smtpPort', 'SMTP 端口')}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('smtpUser', 'SMTP 用户名')}
                    {secret('smtpPass', 'SMTP 密码 / 授权码')}
                  </div>
                  {text('smtpFrom', '发件人地址', '需与 SMTP 用户名一致 如 123456@qq.com')}
                  <p className="rounded bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    密码填邮箱服务商提供的授权码 不是登录密码
                  </p>
                  <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    <p className="text-fg">发件人地址必须与 SMTP 用户名一致</p>
                    <p className="mt-1">
                      QQ 邮箱 网易邮箱会校验发件人与登录账号 不一致时报 501 Mail from address must be same as
                      authorization user
                    </p>
                    <ul className="mt-2 space-y-1">
                      <li>QQ 邮箱 SMTP 服务器 smtp.qq.com 端口 465 或 587 账号与发件人均填 你的QQ号@qq.com</li>
                      <li>企业邮箱或自建邮局 发件人可用自定义域名 但需与登录账号同域</li>
                    </ul>
                    <p className="mt-2">保存后立即生效 连接会按新配置自动重建</p>
                  </div>
                </>
              )}

              {mailChannel === 'aliyun' && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('aliyunAccessKeyId', 'AccessKey ID')}
                    {secret('aliyunAccessKeySecret', 'AccessKey Secret')}
                  </div>
                  {text('aliyunMailAccount', '发信地址', 'DirectMail 控制台的发信地址 如 noreply@mail.example.com')}
                  <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    <p className="text-fg">阿里云邮件推送 DirectMail</p>
                    <p className="mt-1">
                      在邮件推送控制台创建发信地址并完成域名验证 发信地址必须已在控制台存在 否则接口会直接报错
                    </p>
                    <p className="mt-2">AccessKey 建议使用只授权 DirectMail 权限的子账号 密钥保存在服务端不会返回前端</p>
                  </div>
                </>
              )}

              {mailChannel === 'tencent' && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('tencentSecretId', 'SecretId')}
                    {secret('tencentSecretKey', 'SecretKey')}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('tencentMailFrom', '发件人地址', 'SES 控制台已验证的发件地址')}
                    {text('tencentRegion', '地域', '默认 ap-guangzhou')}
                  </div>
                  <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    <p className="text-fg">腾讯云邮件推送 SES</p>
                    <p className="mt-1">
                      先在邮件推送控制台验证发件域名或发件地址 再填写这里 发件人地址需与控制台一致
                    </p>
                    <p className="mt-2">短信密钥可在短信分页单独填写 保存后立即生效</p>
                  </div>
                </>
              )}

              {mailChannel === 'api' && (
                <>
                  {text('mailApiUrl', '发件接口地址', 'https://api.resend.com/emails')}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {secret('mailApiKey', '接口密钥')}
                    {text('mailApiFrom', '发件人地址', '服务商已验证的发件人 如 noreply@yourdomain.com')}
                  </div>
                  <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    <p className="text-fg">接口按通用 JSON 约定调用</p>
                    <p className="mt-1">
                      POST 请求体包含 from to subject html text 密钥放在 Authorization Bearer 请求头 返回 2xx 即视为发送成功
                    </p>
                    <ul className="mt-2 space-y-1">
                      <li>Resend 接口地址 https://api.resend.com/emails 密钥在服务商后台创建 发件人需为已验证域名的邮箱</li>
                      <li>自建转发服务 只要按上面的 JSON 约定接收并返回 2xx 即可接入</li>
                    </ul>
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={handleTestSmtp}
                disabled={testingSmtp}
                className="inline-flex items-center gap-2 rounded border border-line bg-bg px-4 py-2 text-sm transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
              >
                {testingSmtp ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {testingSmtp ? '测试中…' : '保存并测试连接'}
              </button>

                </>
              )}
            </>
              )}

              {notifyChannel === 'sms' && (
                <>
              <label className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40">
                <span>
                  <span className="block text-sm">短信通知</span>
                  <span className="mt-0.5 block text-xs text-fg-muted">
                    关闭后验证码 站长通知与用户通知都不再发短信
                  </span>
                </span>
                <Toggle
                  checked={Boolean(settings.smsEnabled)}
                  onChange={(v) => {
                    set('smsEnabled', v);
                    // 首次开启时给一个默认服务商，避免下拉框为空
                    if (v && String(settings.smsProvider ?? 'none') === 'none') set('smsProvider', 'aliyun');
                  }}
                  label="短信通知"
                />
              </label>

              {Boolean(settings.smsEnabled) && (
                <>
                  <p className="pt-2 text-sm font-medium">服务商</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {selectField(
                      'smsProvider',
                      '短信服务商',
                      '用于联系方式短信验证码与站长通知短信',
                      SMS_PROVIDERS,
                      'aliyun'
                    )}
                    {text('adminPhone', '备用站长手机号', '未设置站长账号时接收通知短信 如 13800138000')}
                  </div>
                  {settings.smsProvider === 'aliyun' && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('aliyunSmsAccessKeyId', '短信 AccessKey ID', '留空回退邮件分页的 AccessKey')}
                        {secret('aliyunSmsAccessKeySecret', '短信 AccessKey Secret')}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('aliyunSmsSignName', '短信签名', '控制台审核通过的签名')}
                        {text('aliyunSmsTemplateCode', '验证码模板 CODE', '模板变量固定为 code')}
                      </div>
                      {text('aliyunSmsNotifyTemplate', '通知模板 CODE', '模板变量固定为 name 与 url')}
                      <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                        短信使用独立的密钥与签名 留空时回退邮件分页的阿里云 AccessKey 验证码模板内容里放一个变量 通知模板放两个变量 顺序 name url
                      </div>
                    </>
                  )}
                  {settings.smsProvider === 'tencent' && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('tencentSmsSecretId', '短信 SecretId', '留空回退邮件分页的 SecretId')}
                        {secret('tencentSmsSecretKey', '短信 SecretKey')}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('tencentSmsSdkAppId', '短信应用 SdkAppId', '以 1400 开头')}
                        {text('tencentSmsSign', '短信签名', '控制台审核通过的签名')}
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('tencentSmsTemplateId', '验证码模板 ID', '模板变量 1 个')}
                        {text('tencentSmsNotifyTemplate', '通知模板 ID', '模板变量 2 个 顺序 name url')}
                      </div>
                      <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                        短信使用独立的密钥 留空时回退邮件分页的 SecretId / SecretKey 模板参数按变量顺序传入 验证码模板只传验证码
                      </div>
                    </>
                  )}

                  <div className="space-y-4">
                    {toggleRow('smsNotifyEnabled', '站长通知发短信', '新友链申请等站长通知同时发短信到站长账号的手机号')}
                    {toggleRow('smsUserNotifyEnabled', '用户通知发短信', '评论审核通过 收到回复时给已绑定手机号的用户发短信')}
                  </div>

                  <button
                    type="button"
                    onClick={handleTestSms}
                    disabled={testingSms}
                    className="inline-flex items-center gap-2 rounded border border-line bg-bg px-4 py-2 text-sm transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-60"
                  >
                    {testingSms ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {testingSms ? '测试中…' : '保存并测试连接'}
                  </button>
                </>
              )}
                </>
              )}
            </>
          )}

          {activeTab === 'captcha' && (
            <>
              {toggleRow('captchaEnabled', '启用人机验证', '开启后登录 注册 忘记密码 友链申请 评论等公开表单需要先完成验证 关闭则全部跳过')}
              {settings.captchaEnabled !== false && (
                <>
                  <p className="pt-2 text-sm font-medium">验证方式</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {selectField(
                      'captchaType',
                      '验证方式',
                      '图形字符 / 算术 / Cloudflare Turnstile 全站统一使用',
                      CAPTCHA_MODES,
                      'ALPHANUMERIC'
                    )}
                    {settings.captchaType === 'ARITHMETIC'
                      ? numberField('captchaArithmeticRange', '计算范围', '加减法运算数的最大值', 5, 99)
                      : numberField('captchaLength', '字符长度', '图形验证码字符数 建议 4 到 6 位', 3, 8)}
                  </div>

                  {settings.captchaType !== 'ARITHMETIC' && settings.captchaType !== 'TURNSTILE' && (
                    <>{toggleRow('captchaCaseSensitive', '字符区分大小写', '开启后输入的验证码必须与图片大小写完全一致')}</>
                  )}

                  {settings.captchaType === 'TURNSTILE' && (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {text('turnstileSiteKey', 'Turnstile Site Key', 'Cloudflare 控制台创建站点后获取')}
                        {secret('turnstileSecretKey', 'Turnstile Secret Key')}
                      </div>
                      <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                        Turnstile 需要同时填写 Site Key 与 Secret Key 留空会导致验证无法通过 可先在 Cloudflare 控制台创建站点获取
                      </div>
                    </>
                  )}

                  <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                    验证码由统一接口 /api/captcha 签发 友链申请 评论区等所有表单共用这一套设置 各场景的开关在对应设置页里
                  </div>
                </>
              )}

              <div className="space-y-2 rounded-lg border border-line bg-bg-secondary/40 p-3">
                <p className="text-sm font-medium">已注册的服务</p>
                <p className="text-xs text-fg-muted">
                  下列场景已接入通用人机验证 使用前必须登记 未登记场景无法签发与校验 插件通过 ctx.captcha.registerScene 登记自己的场景
                </p>
                <div className="space-y-1.5">
                  {captchaScenes.length === 0 ? (
                    <p className="text-xs text-fg-muted">暂无</p>
                  ) : (
                    captchaScenes.map((scene) => (
                      <div
                        key={scene.id}
                        className="anim-fade-in flex items-center justify-between gap-2 rounded border border-line bg-bg px-3 py-2 transition-all duration-200 hover:border-primary/40"
                      >
                        <span className="min-w-0">
                          <span className="block text-sm">{scene.label}</span>
                          <span className="block text-xs text-fg-muted">
                            {scene.description || scene.id}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded bg-bg-secondary px-1.5 py-0.5 text-[11px] text-fg-muted">
                            {scene.source === 'plugin' ? '插件' : '内置'}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] ${
                              scene.enabled ? 'bg-primary/10 text-primary' : 'bg-bg-secondary text-fg-muted'
                            }`}
                          >
                            {scene.enabled ? '已启用' : '未启用'}
                          </span>
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'attachment' && (
            <>
              {/* 二级分类：与主 Tab 同一套分段按钮，平分整行 */}
              <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                {ATTACH_TABS.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAttachTab(key)}
                    className={`flex flex-1 items-center justify-center gap-2 rounded px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] ${
                      attachTab === key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                ))}
              </div>

              {attachTab === 'upload' && (
                <>
              <p className="text-sm font-medium">上传</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {numberField(
                  'uploadMaxSizeMb',
                  '单文件大小上限',
                  '通用附件上限 MB 范围 1 到 512 超过 8MB 自动分片上传 评论图片仍按评论设置',
                  1,
                  512
                )}
                {numberField(
                  'storageQuotaMb',
                  '存储配额（MB）',
                  '所有附件记录大小之和的上限 0 表示不限制 建议设为磁盘可用容量的 70% 左右 磁盘剩余不足 500MB 时无论如何都会拒绝上传',
                  0,
                  1048576
                )}
              </div>
              <div className="space-y-2 rounded border border-line bg-bg px-3.5 py-3">
                <label className="text-sm text-fg-muted">自定义上传扩展名</label>
                <input
                  type="text"
                  value={String(settings.uploadExtraExts ?? '')}
                  onChange={(e) => set('uploadExtraExts', e.target.value)}
                  placeholder="例如 psd, ai, epub（多个用逗号或空格分隔 可带点也可不带）"
                  className={inputClass}
                />
                <p className="text-xs leading-relaxed text-amber-600">
                  自定义后缀仅校验扩展名 不做文件内容检测 可能被伪装文件绕过 存在安全风险
                  请仅添加可信来源确实需要的格式 网页与脚本类后缀（html / js / php 等）不允许自定义
                </p>
                <div className="space-y-1.5 border-t border-line pt-2">
                  <p className="text-xs text-fg-muted">当前支持的扩展名：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {builtinUploadExts.map((ext) => (
                      <span
                        key={`builtin-${ext}`}
                        className="rounded border border-line bg-bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-fg-muted"
                      >
                        {ext}
                      </span>
                    ))}
                    {customUploadExtsPreview.map((ext) => (
                      <span
                        key={`custom-${ext}`}
                        className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] text-amber-700"
                        title="自定义扩展名 不检测文件内容"
                      >
                        {ext}
                      </span>
                    ))}
                  </div>
                  {customUploadExtsPreview.length > 0 && (
                    <p className="text-[11px] text-amber-600">
                      橙色为自定义扩展名 此类文件不检测内容 建议谨慎开放
                    </p>
                  )}
                </div>
              </div>
              <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs text-fg-muted">
                已用 {formatBytes(usedBytes)}
                {quotaMb > 0 ? ` / 配额 ${quotaMb}MB` : ' · 未设置配额'}
                {quotaMb > 0 && (
                  <span className="ml-2">
                    （{Math.min(100, Math.round((usedBytes / (quotaMb * 1024 * 1024)) * 100))}%）
                  </span>
                )}
              </div>
              {toggleRow('uploadDedupeEnabled', '启用秒传去重', '相同内容与大小的附件直接复用 不重复落盘')}
              {selectField(
                'uploadDedupeScope',
                '秒传是否区分存储库',
                '区分时只在本次选择的存储库内查找同内容文件 避免传到 A 库却返回 B 库地址',
                [
                  { value: 'policy', label: '区分（仅当前存储库）' },
                  { value: 'all', label: '不区分（全站复用）' },
                ],
                'policy'
              )}
              <p className="text-xs text-fg-muted">修改后立即生效 已上传的附件不受影响</p>
                </>
              )}

              {attachTab === 'storage' && (
                <>
              <p className="text-xs text-fg-muted">
                存储库的新建 编辑 测试 删除统一在「附件库 → 存储库」里管理 上传时在弹窗里自主选择存储库
              </p>
              <p className="pt-2 text-sm font-medium">按场景指定存储库</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {selectField(
                  'storagePolicyOther',
                  '普通附件',
                  '附件库上传与页面里的普通图片默认落到这个存储库 留空按优先级（0 最高）自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyComment',
                  '评论图片',
                  '评论框里上传的图片默认落到这个存储库 留空按优先级（0 最高）自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyGallery',
                  '相册图片',
                  '相册封面与照片默认落到这个存储库 留空按优先级（0 最高）自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyFriendLink',
                  '友链 Logo',
                  '友链表单里的 Logo 上传默认落到这个存储库 留空按优先级自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyMoment',
                  '说说配图',
                  '发布说说时上传的配图默认落到这个存储库 留空按优先级自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyPost',
                  '文章图片',
                  '文章封面与正文编辑器里的图片默认落到这个存储库 留空按优先级自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
                {selectField(
                  'storagePolicyAvatar',
                  '用户头像',
                  '个人中心上传头像默认落到这个存储库 留空按优先级（0 最高）自动选一条',
                  defaultPolicyOptions,
                  ''
                )}
              </div>
              {pluginSceneList.length > 0 && (
                <>
                  <p className="pt-2 text-sm font-medium">插件页面上传</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {pluginSceneList.map((scene) => {
                      const value = pluginScenePolicyMap()[scene.key] ?? '';
                      return (
                        <div key={scene.key} className="space-y-1.5">
                          <label className="flex items-center gap-1.5 text-sm text-fg-muted">
                            <span className="truncate">{scene.label}</span>
                          </label>
                          <Select
                            value={value}
                            onChange={(next) => setPluginScenePolicy(scene.key, next)}
                            options={defaultPolicyOptions}
                            ariaLabel={scene.label}
                            className="w-full"
                          />
                          <p className="text-xs text-fg-muted">
                            该插件页面里的上传默认落到这个存储库 留空按优先级自动选一条
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              <p className="text-xs text-fg-muted">
                上传弹窗里可自主选择存储库 本地根目录库会按场景自动分目录（相册 友链 说说 文章 评论 头像 其他）
              </p>
              <p className="pt-2 text-sm font-medium">存储运维</p>
              <div className="space-y-2 rounded border border-line bg-bg px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void runStorageAudit()}
                    disabled={storageBusy || !canEdit}
                    className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-50"
                  >
                    {storageBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
                    存储对账
                  </button>
                  <button
                    type="button"
                    onClick={() => void runRebuildReferences()}
                    disabled={storageBusy || !canEdit}
                    className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-50"
                  >
                    {storageBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    重建引用索引
                  </button>
                  {migrateProviderOptions.length > 0 && (
                    <>
                      <Select
                        value={migrateProvider}
                        onChange={setMigrateProvider}
                        options={[
                          { value: '', label: '选择目标后端' },
                          ...migrateProviderOptions,
                        ]}
                        ariaLabel="迁移目标后端"
                        className="w-40"
                      />
                      <button
                        type="button"
                        onClick={() => void runStorageMigrate(true)}
                        disabled={storageBusy || !migrateProvider || !canEdit}
                        className="rounded border border-line px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:opacity-50"
                      >
                        预览迁移
                      </button>
                      <button
                        type="button"
                        onClick={() => void runStorageMigrate(false)}
                        disabled={storageBusy || !migrateProvider || !canEdit}
                        className="rounded bg-primary px-3 py-1.5 text-xs text-white transition-all duration-200 hover:opacity-90 active:scale-95 disabled:opacity-50"
                      >
                        执行迁移
                      </button>
                    </>
                  )}
                </div>
                {storageReport && (
                  <p className="rounded bg-bg-secondary px-3 py-2 text-xs leading-relaxed text-fg-muted">
                    {storageReport}
                  </p>
                )}
                <p className="text-xs leading-relaxed text-fg-muted">
                  对账比较磁盘文件与附件记录 可发现文件丢失与无记录文件 迁移只处理未被内容引用的本地附件
                  被引用的会跳过 避免正文图片地址失效
                  引用索引重建会重新扫描文章 页面 说说 评论 用于修正附件使用状态
                </p>
              </div>
                </>
              )}

              {attachTab === 'safety' && (
                <>
              <p className="pt-2 text-sm font-medium">防盗链</p>
              <div
                className={`flex items-center justify-between gap-4 rounded border border-line bg-bg px-4 py-3 transition-all duration-200 ${
                  settings.hotlinkEnvForced === true ? 'opacity-70' : 'hover:border-primary/40'
                }`}
              >
                <span>
                  <span className="block text-sm">启用防盗链</span>
                  <span className="mt-0.5 block text-xs text-fg-muted">
                    {settings.hotlinkEnvForced === true
                      ? '已通过环境变量 UPLOAD_HOTLINK_PROTECTION=1 强制开启 后台开关不可修改'
                      : '开启后站外引用返回 403 无 Referer 的直链与 RSS 阅读器仍放行 反代与 www 域名自动视为同站'}
                  </span>
                </span>
                <Toggle
                  checked={settings.hotlinkEnvForced === true || settings.hotlinkProtectionEnabled === true}
                  disabled={settings.hotlinkEnvForced === true}
                  onChange={(v) => set('hotlinkProtectionEnabled', v)}
                  label="启用防盗链"
                />
              </div>
              {textarea(
                'hotlinkAllowlist',
                '防盗链豁免域名',
                '每行一个 支持 cdn.example.com 精确匹配与 *.example.com 通配 *.example.com 会同时匹配 example.com 本身及其子域 端口与 www 自动忽略 站点自身域名与 logo favicon 自动豁免'
              )}
                </>
              )}

              {attachTab === 'cleanup' && (
                <>
              <p className="pt-2 text-sm font-medium">生命周期</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {numberField(
                  'attachmentOrphanRetentionHours',
                  '孤儿附件保留',
                  '上传后超过该时长仍无人引用则移入回收站 单位小时',
                  1,
                  720
                )}
                {numberField(
                  'attachmentTrashRetentionHours',
                  '回收站保留',
                  '进入回收站超过该时长且无人引用后物理删除 单位小时',
                  1,
                  720
                )}
              </div>
              <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                孤儿每小时扫描一次 回收站每小时清理一次 修改后在下一轮任务生效
              </div>
                </>
              )}

              {attachTab === 'safety' && (
                <>
              <p className="pt-2 text-sm font-medium">上传病毒扫描</p>
              {toggleRow(
                'virusScanEnabled',
                '启用 ClamAV 扫描',
                '开启后所有上传在落盘前扫描 未部署扫描服务时保持关闭'
              )}
              {(settings.virusScanEnabled === true || Boolean(settings.virusScanHost)) && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('virusScanHost', 'ClamAV 主机', '例如 127.0.0.1 仅填内网或本机地址')}
                    {text('virusScanSocket', 'ClamAV Socket', '可选 填了优先于 TCP 例如 /var/run/clamav/clamd.ctl')}
                    {numberField('virusScanPort', 'ClamAV 端口', 'clamd 的 TCP 端口 默认 3310', 1, 65535)}
                    {numberField('virusScanTimeoutMs', '扫描超时', '单次扫描超时毫秒 默认 10000', 1000, 60000)}
                  </div>
                  {toggleRow('virusScanRequired', '扫描不可用时拒绝上传', '关闭时扫描服务异常会放行 开启后一律拒绝')}
                  <button
                    type="button"
                    onClick={() => void handleTestVirusScan()}
                    disabled={testingScan || !canEdit}
                    className="inline-flex items-center gap-2 rounded border border-line px-3.5 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {testingScan ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                    {testingScan ? '测试中' : '测试连接'}
                  </button>
                </>
              )}
              <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                保存后立即生效 环境变量 CLAMAV_HOST 仍可作为兜底 扫描服务需自行部署并保持病毒库更新
              </div>

              <div className="rounded border border-line bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                评论图片大小在「评论」页配置 附件默认公开直读 需要限制访问的附件在附件库里设为私密后使用签名地址
              </div>
                </>
              )}
            </>
          )}

          {activeTab === 'basic' && siteTab === 'ops' && (
            <div key="site-ops" className="anim-fade-in space-y-4">
              <p className="text-sm font-medium">运维</p>
              {toggleRow('enableSitemap', '启用 Sitemap', '生成站点地图供搜索引擎抓取')}
              <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">Sitemap 内容来源</p>
                    <p className="mt-0.5 text-xs text-fg-muted">
                      关闭某项后该组链接不再写入站点地图 插件来源与自定义链接同样适用
                    </p>
                  </div>
                  <span className="rounded-full bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted">
                    {sitemapSources.filter((source) => source.enabled).length} / {sitemapSources.length} 个来源启用
                    {sitemapExcludedUrls.length > 0 && ` · 已隐藏 ${sitemapExcludedUrls.length} 条`}
                  </span>
                </div>
                <ul className="mt-3 divide-y divide-line/70">
                  {sitemapSources.map((source) => {
                    const checked = !sitemapDisabled.includes(source.id);
                    return (
                      <li key={source.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm">{source.name}</span>
                            <span className="shrink-0 rounded bg-bg-secondary px-1.5 py-0.5 text-[10px] text-fg-muted">
                              {source.origin === 'system' ? '系统' : source.origin === 'plugin' ? '插件' : '自定义'}
                            </span>
                            <span className="shrink-0 text-[11px] text-fg-muted">{source.count} 条</span>
                          </div>
                          {source.urls.length > 0 && (
                            <ul className="mt-1 space-y-0.5">
                              {(expandedSitemapSources.includes(source.id) ? source.urls : source.urls.slice(0, 3)).map(
                                (url) => {
                                  const hidden = sitemapExcludedUrls.includes(url);
                                  return (
                                    <li
                                      key={url}
                                      className={`anim-fade-in group flex min-w-0 items-center justify-between gap-2 rounded px-1 py-0.5 text-[11px] leading-relaxed transition-colors duration-200 hover:bg-bg-secondary/60 ${hidden ? 'opacity-60' : ''}`}
                                    >
                                      <span className={`truncate ${hidden ? 'line-through' : ''}`} title={url}>
                                        {url}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={!canEdit}
                                        onClick={() => toggleSitemapUrl(url)}
                                        title={hidden ? '恢复显示' : '隐藏该链接'}
                                        aria-label={hidden ? `恢复 ${url}` : `隐藏 ${url}`}
                                        className={`shrink-0 text-fg-muted transition-all duration-200 hover:text-primary disabled:cursor-not-allowed ${hidden ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                                      >
                                        {hidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                                      </button>
                                    </li>
                                  );
                                }
                              )}
                            </ul>
                          )}
                          {source.urls.length > 3 && (
                            <button
                              type="button"
                              onClick={() => toggleSitemapExpand(source.id)}
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-primary transition-colors duration-200 hover:text-primary-hover"
                            >
                              {expandedSitemapSources.includes(source.id) ? '收起' : `展开全部 ${source.urls.length} 条`}
                              <ChevronDown
                                className={`h-3 w-3 transition-transform duration-200 ${expandedSitemapSources.includes(source.id) ? 'rotate-180' : ''}`}
                              />
                            </button>
                          )}
                          {source.count > source.urls.length && (
                            <p className="mt-0.5 text-[11px] text-fg-muted">仅列出前 {source.urls.length} 条</p>
                          )}
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={source.name}
                          disabled={!canEdit}
                          onClick={() => toggleSitemapSource(source.id)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ease-smooth active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-primary' : 'bg-line'}`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-300 ease-smooth ${checked ? 'translate-x-6' : 'translate-x-1'}`}
                          />
                        </button>
                      </li>
                    );
                  })}
                  {sitemapSources.length === 0 && (
                    <li className="py-2.5 text-xs text-fg-muted">正在读取来源清单</li>
                  )}
                </ul>
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-xs font-medium">自定义链接</p>
                  {sitemapCustomUrls.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {sitemapCustomUrls.map((url) => (
                        <span
                          key={url}
                          className="anim-fade-in inline-flex items-center gap-1 rounded-full border border-line bg-bg-secondary px-2 py-0.5 text-[11px] text-fg-muted"
                        >
                          <span className="max-w-[220px] truncate" title={url}>
                            {url}
                          </span>
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => removeSitemapCustomUrl(url)}
                            className="transition-colors duration-200 hover:text-red-500"
                            aria-label={`移除 ${url}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex gap-2">
                    <input
                      value={sitemapCustomInput}
                      onChange={(event) => setSitemapCustomInput(event.target.value)}
                      placeholder="/about 或 https://example.com/page"
                      className="min-w-0 flex-1 rounded border border-line bg-bg px-3 py-2 text-sm transition-colors duration-200 focus:border-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!canEdit || !sitemapCustomInput.trim()}
                      onClick={addSitemapCustomUrl}
                      className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      添加
                    </button>
                  </div>
                </div>
              </div>
              {toggleRow('enableRss', '启用 RSS', '输出 RSS 与 Atom 订阅源 关闭后前台不再声明订阅地址')}
              {selectField(
                'ipSource',
                '访客 IP 获取方式',
                '宝塔/1P 反代或 CDN 已写头的选对应项；拿不准选自动',
                [
                  { value: 'auto', label: '自动（按代理头优先级判断）' },
                  { value: 'x-forwarded-for', label: 'X-Forwarded-For（通用反代）' },
                  { value: 'x-real-ip', label: 'X-Real-IP（nginx 常用）' },
                  { value: 'cf-connecting-ip', label: 'CF-Connecting-IP（Cloudflare）' },
                  { value: 'custom', label: '自定义代理头' },
                  { value: 'direct', label: '直连（不读任何头）' },
                ],
              )}
              {settings.ipSource === 'custom' &&
                text('ipCustomHeader', '自定义代理头名称', '如 X-CDN-Real-IP 大小写不限')}
              <p className="pt-2 text-sm font-medium">扩展开发</p>
              {secret('extDevToken', '扩展开发令牌')}
              <p className="text-xs text-fg-muted">
                供 CLI ext dev 热更新插件与主题时鉴权 留空即关闭这条通道 后台登录安装不受影响
              </p>
              <p className="pt-2 text-sm font-medium">备份与主题</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('autoBackupCron', '自动备份 Cron', '如 0 3 * * *（留空关闭）')}
                {number('autoBackupKeep', '备份保留份数')}
              </div>
              <p className="pt-2 text-sm font-medium">访问统计维护</p>
              {number('analyticsBusyPvThreshold', '夜间任务高峰阈值（15 分钟 PV）')}
              <p className="text-xs text-fg-muted">
                凌晨 2–4 点的统计维护任务执行前会检查最近 15 分钟的前台访问量，超过该值视为高峰，跳过本轮等下一次检查。
              </p>
            </div>
          )}

          {activeTab === 'basic' && siteTab === 'appearance' && (
            <div key="site-appearance" className="anim-fade-in space-y-1.5">
              <label className="text-sm text-fg-muted">主题主色</label>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(String(settings.primaryColor ?? '')) ? String(settings.primaryColor) : '#3b82f6'}
                  onChange={(e) => set('primaryColor', e.target.value)}
                  className="h-10 w-14 shrink-0 cursor-pointer rounded border border-line bg-bg p-1"
                />
                <input
                  type="text"
                  value={String(settings.primaryColor ?? '')}
                  onChange={(e) => set('primaryColor', e.target.value)}
                  placeholder="#3b82f6"
                  className={`${inputClass} max-w-[180px] font-mono`}
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                {PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    onClick={() => set('primaryColor', c)}
                    className={`h-8 w-8 rounded-full transition-all duration-200 hover:scale-110 active:scale-95 ${
                      settings.primaryColor === c ? 'ring-2 ring-fg ring-offset-2 ring-offset-bg' : 'ring-1 ring-line'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          )}
          </div>
        </fieldset>
      </div>
    </div>
  );
}
