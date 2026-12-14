'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCode2,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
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

  function handleTabsPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--y', `${e.clientY - rect.top}px`);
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
        onPointerMove={handleTabsPointerMove}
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
              {toggleRow('commentModeration', '评论先审后发', '新评论需审核通过后展示')}
              {toggleRow('enableRss', '启用 RSS', '提供订阅源输出')}
              {toggleRow('enableSitemap', '启用 Sitemap', '生成站点地图供搜索引擎抓取')}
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
