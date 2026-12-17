'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCode2,
  Globe,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  MessagesSquare,
  Palette,
  Save,
  Search,
  ShieldCheck,
  Send,
} from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Toggle from '@/components/admin/Toggle';
import ImageInput from '@/components/admin/ImageInput';
import Select from '@/components/admin/Select';

type SettingsMap = Record<string, unknown>;

const TABS = [
  { key: 'basic', label: '基本', icon: Globe },
  { key: 'seo', label: 'SEO', icon: Search },
  { key: 'interact', label: '互动', icon: MessageSquare },
  { key: 'links', label: '友链', icon: Link2 },
  { key: 'comment', label: '评论', icon: MessagesSquare },
  { key: 'markdown', label: 'Markdown', icon: FileCode2 },
  { key: 'smtp', label: 'SMTP', icon: Mail },
  { key: 'security', label: '登录/运维', icon: ShieldCheck },
  { key: 'appearance', label: '外观', icon: Palette },
] as const;

type TabKey = (typeof TABS)[number]['key'];

const PRESET_COLORS = ['#3b82f6', '#0f172a', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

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
  const [settings, setSettings] = useState<SettingsMap>({});
  // 接口返回的 canEdit：没有「更改设置」权限时整个界面只读
  const canEdit = settings.canEdit === true;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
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
      if (!res.ok) throw new Error(String(res.status));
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
      toast('设置已保存');
    } catch {
      toast('保存失败 请稍后重试', 'error');
    }
    setSaving(false);
  }

  // SMTP 连接测试：先保存当前表单再验证，避免测到旧配置
  async function handleTestSmtp() {
    if (testingSmtp) return;
    setTestingSmtp(true);
    try {
      await handleSave();
      const res = await fetch('/api/console/settings/test-smtp', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      toast(data?.message || (data?.ok ? 'SMTP 连接成功' : 'SMTP 连接失败'), data?.ok ? 'success' : 'error');
    } catch {
      toast('SMTP 连接测试失败', 'error');
    }
    setTestingSmtp(false);
  }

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

  function textarea(key: string, label: string, placeholder?: string) {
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

  function selectField(key: string, label: string, hint: string, options: { value: string; label: string }[]) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <Select
          value={String(settings[key] ?? 'auto')}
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

  function toggleRow(key: string, label: string, hint?: string) {
    return (
      <label
        key={key}
        className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40"
      >
        <span>
          <span className="block text-sm">{label}</span>
          {hint && <span className="mt-0.5 block text-xs text-fg-muted">{hint}</span>}
        </span>
        <Toggle checked={Boolean(settings[key])} onChange={(v) => set(key, v)} label={label} />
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

  function captchaToggle(key: string, label: string, hint?: string) {
    return (
      <label key={key} className="flex cursor-pointer items-center justify-between rounded border border-line bg-bg px-4 py-3 transition-all duration-200 hover:border-primary/40">
        <span>
          <span className="block text-sm">{label}</span>
          {hint && <span className="mt-0.5 block text-xs text-fg-muted">{hint}</span>}
        </span>
        <Toggle checked={Boolean(captchaConfig[key])} onChange={(v) => setCaptcha({ [key]: v })} label={label} />
      </label>
    );
  }

  function captchaField(key: string, label: string, type: 'text' | 'number' | 'password' = 'text', hint?: string) {
    return (
      <div key={key} className="space-y-1.5">
        <label className="text-sm text-fg-muted">{label}</label>
        <input
          type={type}
          value={captchaConfig[key] == null ? '' : String(captchaConfig[key])}
          onChange={(e) =>
            setCaptcha({ [key]: e.target.value === '' ? '' : type === 'number' ? Number(e.target.value) : e.target.value })
          }
          placeholder={type === 'password' && captchaConfig.hasTurnstileSecret ? '已设置 留空不修改' : undefined}
          autoComplete={type === 'password' ? 'new-password' : undefined}
          className={inputClass}
        />
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
      </div>
    );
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
              <div className="grid gap-4 sm:grid-cols-2">
                {text('title', '站点标题')}
                {text('subtitle', '站点副标题')}
              </div>
              {textarea('description', '站点描述')}
              {text('url', '站点 URL', 'https://example.com')}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-sm text-fg-muted">站点 Logo</label>
                  <ImageInput value={String(settings.logo ?? '')} onChange={(v) => set('logo', v)} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm text-fg-muted">Favicon</label>
                  <ImageInput value={String(settings.favicon ?? '')} onChange={(v) => set('favicon', v)} />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('icp', 'ICP 备案号', '如 京ICP备xxxxxxxx号')}
                {text('footerText', '页脚文字')}
              </div>
            </>
          )}

          {activeTab === 'seo' && (
            <>
              {text('keywords', '关键词', '多个关键词以英文逗号分隔')}
              {text('author', '作者')}
              {text('googleVerification', 'Google 站点验证码')}
              {text('baiduVerification', '百度站点验证码')}
            </>
          )}

          {activeTab === 'interact' && (
            <>
              {toggleRow('allowRegister', '开放注册', '允许访客注册账号')}
              {toggleRow('enableRss', '启用 RSS', '提供订阅源输出')}
              {toggleRow('enableSitemap', '启用 Sitemap', '生成站点地图供搜索引擎抓取')}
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
            </>
          )}

          {activeTab === 'links' && (
            <>
              <p className="text-sm font-medium">基本</p>
              {text('linkPageTitle', '友链页标题', '前台 /links 页面的标题')}
              {toggleRow('linkCommentsEnabled', '显示友链评论区', '关闭后前台友链页隐藏留言区 提交接口同时拒绝')}

              <p className="pt-2 text-sm font-medium">友链申请</p>
              {toggleRow('linkApplicationEnabled', '允许访客申请友链', '关闭后前台隐藏申请入口 提交接口同时拒绝')}
              {settings.linkApplicationEnabled === true && (
                <>
                  {toggleRow('linkSelfSubmissionEnabled', '允许访客自助提交', '关闭后仅管理员可添加友链 访客申请接口一并拒绝')}
                  {numberField('linkApplicationCapacity', '待审核申请上限', '达到上限后暂停接收新申请 用于防止灌水', 1, 10000)}
                  {toggleRow('linkApplicationNotify', '新申请邮件通知', '创建成功后向站长邮箱发送提醒')}
                  {toggleRow('linkCommentApplyEnabled', '从评论中识别申请', '访客评论包含站外链接时 自动生成一条待审核申请')}
                </>
              )}

              <p className="pt-2 text-sm font-medium">链接检测</p>
              {toggleRow('linkVerifyEnabled', '启用定时检测', '关闭后只能在友链管理里手动检测')}
              {settings.linkVerifyEnabled === true && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {numberField('linkVerifyIntervalHours', '检测间隔（小时）', '同一条链接两次检测的最小间隔', 1, 720)}
                    {numberField('linkVerifyMaxPerRun', '每轮最多检测数', '单次任务处理的链接上限', 1, 500)}
                  </div>
                  {toggleRow('linkVerifyCheckBacklink', '同时检测反链', '抓取对方友链页 判断是否链接回本站')}
                </>
              )}

              <p className="pt-2 text-sm font-medium">RSS 订阅</p>
              {toggleRow('linkRssEnabled', '自动抓取订阅', '链接未填订阅地址时 自动从站点发现 RSS')}
              {settings.linkRssEnabled === true && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {numberField('linkRssIntervalHours', '抓取间隔（小时）', '同一条链接两次抓取的最小间隔', 1, 720)}
                  {numberField('linkRssMaxPerRun', '每轮最多抓取数', '单次任务处理的链接上限', 1, 500)}
                </div>
              )}
              {toggleRow('linkRssPublic', '公开订阅动态', '开启后匿名访问者可读取已抓取的 RSS 条目')}

              <div className="space-y-2 rounded-lg border border-line bg-bg-secondary/40 p-3">
                <p className="text-sm font-medium">相关入口</p>
                <p className="text-xs text-fg-muted">
                  友链分组、排序、批量导入、可达性与反链检测、申请审核、订阅动态都在「友链管理」里操作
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

          {activeTab === 'comment' && (
            <>
              <p className="text-sm font-medium">基础</p>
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
              {commentToggle('allowNotificationToggle', '允许评论者关闭回复通知')}
              {commentToggle('enablePrivate', '支持私密评论和回复', '私密评论仅作者与管理员可见')}
              {commentToggle('showPrivateBadge', '显示私密状态标识')}

              <p className="pt-2 text-sm font-medium">编辑器</p>
              {commentToggle('enableEmoji', '启用表情选择器')}
              {commentField('placeholder', '评论框占位符', '留空使用默认文案')}
              {commentToggle('enableUpload', '启用图片上传', '仅支持 JPEG / PNG / GIF / WebP / AVIF')}
              {Boolean(commentConfig.enableUpload) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {commentToggle('uploadAnonymous', '允许匿名用户上传')}
                  {commentField('uploadMaxSize', '单图大小上限 MiB', undefined, 'number')}
                </div>
              )}

              <p className="pt-2 text-sm font-medium">验证码</p>
              {captchaToggle('enable', '启用验证码')}
              {Boolean(captchaConfig.enable) && (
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
                  <div className="space-y-1.5">
                    <label className="text-sm text-fg-muted">验证码类型</label>
                    <Select
                      value={String(captchaConfig.type ?? 'ALPHANUMERIC')}
                      onChange={(v) => setCaptcha({ type: v })}
                      options={[
                        { value: 'ALPHANUMERIC', label: '字母数字组合' },
                        { value: 'ARITHMETIC', label: '算术验证码' },
                        { value: 'TURNSTILE', label: 'Cloudflare Turnstile' },
                      ]}
                      ariaLabel="验证码类型"
                      className="w-full"
                    />
                  </div>

                  {captchaConfig.type === 'TURNSTILE' ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {captchaField('turnstileSiteKey', 'Turnstile Site Key')}
                      {captchaField('turnstileSecret', 'Turnstile Secret Key', 'password')}
                    </div>
                  ) : captchaConfig.type === 'ARITHMETIC' ? (
                    captchaField('arithmeticRange', '计算范围', 'number', '加减法运算数的最大值')
                  ) : (
                    <>
                      {captchaField('length', '验证码长度', 'number', '建议 4-6 位')}
                      {captchaToggle('ignoreCase', '忽略大小写', '校验评论验证码时 A 与 a 视为相同')}
                    </>
                  )}
                </>
              )}

              <p className="pt-2 text-sm font-medium">头像</p>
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
            </>
          )}

          {activeTab === 'markdown' && (
            <>
              {/* 仅保留渲染内核实际生效的开关 其余语法能力由 Momark 内核默认处理 */}
              {toggleRow('enableWikiLink', '启用 WikiLink 语法', '支持 [[页面名]] 双链')}
              {toggleRow('enableEmailProtection', '邮箱地址防爬保护')}
            </>
          )}

          {activeTab === 'smtp' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('smtpHost', 'SMTP 服务器', 'smtp.example.com')}
                {number('smtpPort', 'SMTP 端口')}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('smtpUser', 'SMTP 用户名')}
                {secret('smtpPass', 'SMTP 密码 / 授权码')}
              </div>
              {text('smtpFrom', '发件人地址', 'noreply@example.com')}
              <p className="rounded bg-bg-secondary px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted">
                配置 SMTP 后 评论通知等邮件才能正常发送 密码建议使用邮箱服务商提供的授权码
              </p>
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

          {activeTab === 'security' && (
            <>
              <p className="text-sm font-medium">第三方登录</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('oauthGithubId', 'GitHub Client ID')}
                {secret('oauthGithubSecret', 'GitHub Client Secret')}
                {text('oauthGoogleId', 'Google Client ID')}
                {secret('oauthGoogleSecret', 'Google Client Secret')}
                {text('oauthWechatId', '微信 AppID')}
                {secret('oauthWechatSecret', '微信 AppSecret')}
              </div>
              <p className="text-xs text-fg-muted">
                回调地址：站点的 /api/auth/callback/github、/api/auth/callback/google、/api/auth/callback/wechat；留空即关闭对应登录方式。
              </p>

              <p className="pt-2 text-sm font-medium">LDAP</p>
              {toggleRow('enableLdap', '启用 LDAP 登录', '需服务器安装 ldapjs 依赖')}
              {settings.enableLdap && (
                <>
                  {text('ldapUrl', 'LDAP 地址', 'ldap://127.0.0.1:389')}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {text('ldapBindDn', 'Bind DN', 'cn=admin,dc=example,dc=com')}
                    {secret('ldapBindPassword', 'Bind 密码')}
                  </div>
                  {text('ldapBaseDn', 'Base DN', 'ou=users,dc=example,dc=com')}
                  {text('ldapUserFilter', '用户过滤器', '(uid={username})')}
                </>
              )}

              <p className="pt-2 text-sm font-medium">运维</p>
              {toggleRow('allowThemeGitInstall', '允许从 Git 安装主题', '仅支持 http(s) 仓库地址')}
              <div className="grid gap-4 sm:grid-cols-2">
                {text('autoBackupCron', '自动备份 Cron', '如 0 3 * * *（留空关闭）')}
                {number('autoBackupKeep', '备份保留份数')}
              </div>
            </>
          )}

          {activeTab === 'appearance' && (
            <div className="space-y-1.5">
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
