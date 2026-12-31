'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Activity, BarChart3, Bot, Eye, FileText, Loader2, LogIn, MapPin, MonitorSmartphone, RefreshCw, Route, Search, TrendingUp, Users } from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import Select from '@/components/admin/Select';
import { decodeRouteSlug } from '@/lib/slug';

interface TrendPoint {
  date: string;
  pv: number;
  uv: number;
  /** 去重登录用户数（uv 是会话数，含匿名访客） */
  loginUv: number;
}

interface TopPost {
  title: string;
  slug: string;
  views: number;
}

interface SourceItem {
  referer: string;
  count: number;
}

interface TopPathItem {
  path: string;
  count: number;
  lastViewedAt: string | null;
}

interface DeviceStats {
  mobile: number;
  desktop: number;
  tablet: number;
  total: number;
  days: number;
}

interface DetailedStats {
  pvTrend: TrendPoint[];
  topPosts: TopPost[];
  sources: SourceItem[];
  topPaths: TopPathItem[];
  totalPvAllTime: number;
  devices: DeviceStats;
}

interface LoginLogItem {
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

interface LoginLogsData {
  list: LoginLogItem[];
  total: number;
  page: number;
  pageSize: number;
  today: { success: number; fail: number };
}

export default function StatsPage() {
  return (
    <ToastProvider>
      <StatsContent />
    </ToastProvider>
  );
}

function StatsContent() {
  const toast = useToast();
  const [stats, setStats] = useState<DetailedStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(30);
  // 归属地更新后递增，子卡片各自重新拉取明细
  const [refreshKey, setRefreshKey] = useState(0);
  const [geoLoading, setGeoLoading] = useState(false);
  const [updating, setUpdating] = useState(false);

  // 手动触发聚合与缓存重算（服务端校验 stats:view 权限）
  const updateStats = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      const res = await fetch('/api/console/stats/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      if (!res.ok) throw new Error('请求失败');
      const data = (await res.json()) as { skipped?: boolean; pv?: number; uv?: number };
      if (data.skipped) {
        toast('正在更新中，请稍候', 'info');
      } else {
        toast(`数据已更新${data.pv != null ? ` · ${data.pv} PV` : ''}`, 'success');
        setRefreshKey((key) => key + 1);
        load();
      }
    } catch {
      toast('更新数据失败', 'error');
    }
    setUpdating(false);
  };


  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/console/stats/detailed?days=${days}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('请求失败');
      setStats((await res.json()) ?? {});
    } catch {
      toast('加载统计数据失败', 'error');
    }
    setLoading(false);
  }, [days, toast]);

  useEffect(() => {
    load();
  }, [load]);

  // 手动补全归属地为空的访问记录（服务端校验 tool:maintenance 权限）
  const refreshGeo = async () => {
    if (geoLoading) return;
    setGeoLoading(true);
    try {
      const res = await fetch('/api/console/stats/geo-refresh', { method: 'POST' });
      if (!res.ok) throw new Error('请求失败');
      const data = (await res.json()) as { ips: number; updated: number };
      if (data.updated > 0) {
        toast(`已补全 ${data.updated} 条归属地`, 'success');
        setRefreshKey((key) => key + 1);
        load();
      } else {
        toast('归属地都已是最新', 'info');
      }
    } catch {
      toast('更新归属地失败', 'error');
    }
    setGeoLoading(false);
  };

  const totalPv = useMemo(() => (stats?.pvTrend ?? []).reduce((sum, d) => sum + (d.pv || 0), 0), [stats]);
  const totalUv = useMemo(() => (stats?.pvTrend ?? []).reduce((sum, d) => sum + (d.uv || 0), 0), [stats]);
  const totalLoginUv = useMemo(
    () => (stats?.pvTrend ?? []).reduce((sum, d) => sum + (d.loginUv || 0), 0),
    [stats]
  );
  const averagePv = stats?.pvTrend.length ? Math.round(totalPv / stats.pvTrend.length) : 0;
  const peakDay = useMemo(() => [...(stats?.pvTrend ?? [])].sort((a, b) => b.pv - a.pv)[0], [stats]);

  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="skeleton h-9 w-40" />
        <div className="skeleton h-80 w-full" />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="skeleton h-80 w-full" />
          <div className="skeleton h-80 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7 pb-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-primary">
            <Activity className="h-3.5 w-3.5" /> 数据中心
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">访问统计</h1>
          <p className="mt-1 text-sm text-fg-muted">了解站点流量、内容表现与访客行为</p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={String(days)}
            onChange={(value) => setDays(Number(value))}
            options={[7, 30, 90, 365].map((value) => ({ value: String(value), label: `近 ${value} 天` }))}
            ariaLabel="统计周期"
            className="w-[7.5rem]"
          />
          <button
            type="button"
            onClick={refreshGeo}
            disabled={geoLoading}
            aria-label="更新归属地"
            title="重新解析归属地为空的访问记录"
            className="flex h-[38px] items-center gap-1.5 rounded-lg border border-line bg-bg px-3 text-sm text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {geoLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <MapPin className="h-4 w-4" />
            )}
            更新归属地
          </button>
          <button
            type="button"
            onClick={updateStats}
            disabled={updating}
            aria-label="更新数据"
            title="立即聚合最新访问记录并刷新统计"
            className="group flex h-[38px] items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-medium text-white shadow-sm transition-all duration-200 hover:bg-primary-hover hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 transition-transform duration-500 ${updating ? 'animate-spin' : 'group-hover:rotate-180'}`} />
            更新数据
          </button>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={`${days} 天浏览量`} value={totalPv} icon={Eye} hint="PV · 页面浏览总次数" />
        <MetricCard label={`${days} 天访客`} value={totalUv} icon={Users} hint="UV · 按匿名会话去重" />
        <MetricCard label="日均浏览量" value={averagePv} icon={TrendingUp} hint="所选周期的每日平均 PV" />
        <MetricCard label="历史累计浏览" value={stats?.totalPvAllTime ?? 0} icon={BarChart3} hint={peakDay ? `周期峰值 ${peakDay.date} · ${peakDay.pv.toLocaleString('zh-CN')} PV` : '全站前台累计 PV'} />
      </section>

      <TrendChartSection
        data={stats?.pvTrend ?? []}
        totalPv={totalPv}
        totalUv={totalUv}
        totalLoginUv={totalLoginUv}
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <TopPostsSection posts={stats?.topPosts ?? []} />
        <SourcesSection sources={stats?.sources ?? []} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <DevicesSection devices={stats?.devices ?? null} />
        <PathsSection paths={stats?.topPaths ?? []} totalPv={stats?.totalPvAllTime ?? 0} />
      </div>

      <BotsSection days={days} />

      <section className="space-y-3">
        <div><h2 className="text-lg font-semibold">访客行为</h2><p className="text-sm text-fg-muted">查看访客和具体页面访问记录</p></div>
        <VisitorsSection />
        <VisitLogsSection refreshKey={refreshKey} />
      </section>

      <section className="space-y-3">
        <div><h2 className="text-lg font-semibold">安全与登录</h2><p className="text-sm text-fg-muted">最近的登录尝试和验证方式</p></div>
        <LoginLogsSection />
      </section>
    </div>
  );
}

function MetricCard({ label, value, icon: Icon, hint }: { label: string; value: number; icon: typeof Eye; hint: string }) {
  return <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5">
    <div className="flex items-center justify-between"><p className="text-sm text-fg-muted">{label}</p><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="h-4 w-4" /></span></div>
    <p className="mt-3 text-3xl font-semibold tracking-tight tabular-nums">{value.toLocaleString('zh-CN')}</p>
    <p className="mt-1 truncate text-xs text-fg-muted">{hint}</p>
  </div>;
}

/* ═══════════ 折线图（纯 SVG） ═══════════ */

function TrendChartSection({
  data,
  totalPv,
  totalUv,
  totalLoginUv,
}: {
  data: TrendPoint[];
  totalPv: number;
  totalUv: number;
  totalLoginUv: number;
}) {
  const [hover, setHover] = useState<number | null>(null);

  const W = 800;
  const H = 280;
  const PL = 46;
  const PR = 14;
  const PT = 18;
  const PB = 32;
  const innerW = W - PL - PR;
  const innerH = H - PT - PB;

  const max = useMemo(() => {
    const raw = Math.max(1, ...data.map((d) => Math.max(d.pv || 0, d.uv || 0)));
    const step = Math.pow(10, Math.floor(Math.log10(raw)));
    return Math.ceil(raw / step) * step;
  }, [data]);

  const x = (i: number) => (data.length <= 1 ? PL + innerW / 2 : PL + (i / (data.length - 1)) * innerW);
  const y = (v: number) => PT + innerH - (Math.max(0, v) / max) * innerH;

  const pvPoints = data.map((d, i) => `${x(i)},${y(d.pv || 0)}`).join(' ');
  const uvPoints = data.map((d, i) => `${x(i)},${y(d.uv || 0)}`).join(' ');
  const areaPath =
    data.length > 0
      ? `M ${x(0)},${y(data[0]?.pv || 0)} ${data
          .slice(1)
          .map((d, i) => `L ${x(i + 1)},${y(d.pv || 0)}`)
          .join(' ')} L ${x(data.length - 1)},${PT + innerH} L ${x(0)},${PT + innerH} Z`
      : '';

  const hovered = hover != null ? data[hover] : null;
  const gridValues = [max, max * 0.75, max * 0.5, max * 0.25, 0];

  if (data.length === 0) {
    return (
      <div className="anim-fade-in rounded-lg border border-dashed border-line px-6 py-16 text-center text-fg-muted">
        <TrendingUp className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
        <p className="mt-3 text-sm">暂无访问数据</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.05s' }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <BarChart3 className="h-4 w-4 text-primary" />
          流量趋势
        </h2>
        <div className="flex items-center gap-4 text-xs text-fg-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-primary" />
            PV 合计 {totalPv.toLocaleString('zh-CN')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-fg" />
            UV 合计 {totalUv.toLocaleString('zh-CN')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border border-fg-muted" />
            登录访客 {totalLoginUv.toLocaleString('zh-CN')}
          </span>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-fg-muted">
        所选日期范围内的前台页面数据，已排除爬虫。PV 为浏览量，UV 按匿名会话去重，登录访客按账号和日期去重
      </p>

      <div className="relative mt-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" preserveAspectRatio="xMidYMid meet" role="img" aria-label="近 30 天 PV UV 趋势图">
          <defs>
            <linearGradient id="pvArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* 网格与纵轴刻度 */}
          {gridValues.map((v, i) => {
            const gy = y(v);
            return (
              <g key={i}>
                <line x1={PL} y1={gy} x2={W - PR} y2={gy} stroke="var(--color-border)" strokeWidth="1" strokeDasharray={v === 0 ? '0' : '3 4'} />
                <text x={PL - 8} y={gy + 3.5} textAnchor="end" fontSize="10" fill="var(--color-fg-muted)">
                  {v >= 10000 ? `${Math.round(v / 1000)}k` : v}
                </text>
              </g>
            );
          })}

          {/* PV 面积 */}
          <path d={areaPath} fill="url(#pvArea)" />

          {/* 折线 */}
          <polyline points={pvPoints} fill="none" stroke="var(--color-primary)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          <polyline points={uvPoints} fill="none" stroke="var(--color-fg)" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" opacity="0.55" />

          {/* 数据点 */}
          {data.map((d, i) => (
            <circle key={`p-${i}`} cx={x(i)} cy={y(d.pv || 0)} r={hover === i ? 4.5 : 2.5} fill="var(--color-primary)" className="transition-all duration-150" />
          ))}
          {data.map((d, i) => (
            <circle key={`u-${i}`} cx={x(i)} cy={y(d.uv || 0)} r={hover === i ? 3.5 : 1.8} fill="var(--color-fg)" opacity="0.7" className="transition-all duration-150" />
          ))}

          {/* hover 高亮竖线 */}
          {hover != null && (
            <line x1={x(hover)} y1={PT} x2={x(hover)} y2={PT + innerH} stroke="var(--color-primary)" strokeWidth="1" strokeDasharray="3 3" opacity="0.5" />
          )}

          {/* 横轴日期 */}
          {data.map((d, i) => {
            const show = i % 7 === 0 || i === data.length - 1;
            if (!show) return null;
            return (
              <text key={`x-${i}`} x={x(i)} y={H - 10} textAnchor="middle" fontSize="10" fill="var(--color-fg-muted)">
                {String(d.date ?? '').slice(5)}
              </text>
            );
          })}

          {/* hover 交互区 */}
          {data.map((_, i) => {
            const half = data.length <= 1 ? innerW / 2 : innerW / data.length / 2;
            const x0 = i === 0 ? PL : x(i) - half;
            const x1 = i === data.length - 1 ? W - PR : x(i) + half;
            return (
              <rect
                key={`h-${i}`}
                x={x0}
                y={PT}
                width={Math.max(2, x1 - x0)}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover((cur) => (cur === i ? null : cur))}
                style={{ cursor: 'crosshair' }}
              />
            );
          })}
        </svg>

        {/* 悬浮提示 */}
        {hovered && hover != null && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-bg px-3 py-2 text-xs shadow-lg anim-fade-in"
            style={{
              left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%`,
              top: `${(y(hovered.pv || 0) / H) * 100}%`,
              transform: 'translate(-50%, -130%)',
            }}
          >
            <p className="font-medium">{hovered.date}</p>
            <p className="mt-1 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-primary" />
              PV {Number(hovered.pv || 0).toLocaleString('zh-CN')}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-fg" />
              UV {Number(hovered.uv || 0).toLocaleString('zh-CN')}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full border border-fg-muted" />
              登录访客 {Number(hovered.loginUv || 0).toLocaleString('zh-CN')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════ 热门文章 ═══════════ */

function TopPostsSection({ posts }: { posts: TopPost[] }) {
  const maxViews = Math.max(1, ...posts.map((p) => p.views || 0));
  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.1s' }}>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <FileText className="h-4 w-4 text-primary" />
        所选周期热门文章 Top 10
      </h2>
      {posts.length === 0 ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">暂无文章访问数据</p>
      ) : (
        <ol className="mt-4 space-y-3 stagger">
          {posts.slice(0, 10).map((post, i) => (
            <li key={post.slug ?? i} className="group">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-xs font-bold ${
                    i < 3 ? 'bg-primary text-white' : 'bg-bg-secondary text-fg-muted'
                  }`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">{post.title}</span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-muted">
                  <Eye className="h-3.5 w-3.5" />
                  {Number(post.views || 0).toLocaleString('zh-CN')}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg-secondary" style={{ marginLeft: '2.125rem' }}>
                <div
                  className="h-full rounded-full bg-primary transition-all duration-700 ease-smooth group-hover:opacity-80"
                  style={{ width: `${Math.max(3, ((post.views || 0) / maxViews) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ═══════════ 来源分布 ═══════════ */

function SourcesSection({ sources }: { sources: SourceItem[] }) {
  const total = sources.reduce((sum, s) => sum + (s.count || 0), 0) || 1;
  const maxCount = Math.max(1, ...sources.map((s) => s.count || 0));
  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.15s' }}>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <TrendingUp className="h-4 w-4 text-primary" />
        来源分布
      </h2>
      {sources.length === 0 ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">暂无来源数据</p>
      ) : (
        <div className="mt-4 space-y-3 stagger">
          {sources.map((s) => (
            <div key={s.referer || 'direct'} className="group">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">{s.referer || '直接访问'}</span>
                <span className="shrink-0 text-xs text-fg-muted">
                  {Number(s.count || 0).toLocaleString('zh-CN')} · {Math.round(((s.count || 0) / total) * 100)}%
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-bg-secondary">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary to-primary-hover transition-all duration-700 ease-smooth group-hover:opacity-80"
                  style={{ width: `${Math.max(3, ((s.count || 0) / maxCount) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═══════════ 登录记录 ═══════════ */

const LOGIN_METHOD_LABELS: Record<string, string> = {
  password: '密码',
  'email-code': '邮箱验证码',
  'sms-code': '短信验证码',
  ldap: 'LDAP',
  passkey: '通行密钥',
  authenticator: '验证器',
  github: 'GitHub',
  google: 'Google',
  wechat: '微信',
  'wechat-mp': '微信公众号',
  wecom: '企业微信',
  'wecom-third': '企业微信扫码',
  qq: 'QQ',
  dingtalk: '钉钉',
  feishu: '飞书',
  baidu: '百度',
  weibo: '微博',
  aliyun: '阿里云',
};

function loginMethodLabel(method: string | null): string {
  if (!method) return '未知方式';
  const [base, extra] = method.split('+');
  const label = LOGIN_METHOD_LABELS[base] ?? base;
  return extra === 'authenticator' ? `${label} + 动态码` : label;
}

function loginReasonLabel(reason: string | null): string {
  if (!reason) return '';
  if (reason === 'AUTH_FAILED') return '凭证校验失败';
  if (reason === 'LOCKED') return '失败次数过多已锁定';
  return reason;
}

/* ═══════════ 设备分布（全时段累计，凌晨任务统计） ═══════════ */

function DevicesSection({ devices }: { devices: DeviceStats | null }) {
  const items = [
    { key: 'mobile', label: '手机', color: 'bg-primary' },
    { key: 'desktop', label: '电脑', color: 'bg-sky-500' },
    { key: 'tablet', label: '平板', color: 'bg-violet-400' },
  ] as const;
  const total = devices?.total ?? 0;

  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.22s' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MonitorSmartphone className="h-4 w-4 text-primary" />
          设备分布
        </h2>
        {total > 0 && (
          <span className="rounded bg-bg-secondary px-2 py-1 text-xs text-fg-muted">
            累计 <span className="font-semibold tabular-nums text-fg">{total.toLocaleString('zh-CN')}</span> 次访问
            {devices?.days ? ` · ${devices.days} 天` : ' · 明细现场统计'}
          </span>
        )}
      </div>
      {total === 0 ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          暂无设备数据
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((item) => {
            const value = devices?.[item.key] ?? 0;
            const pct = total > 0 ? (value / total) * 100 : 0;
            return (
              <div key={item.key} className="flex items-center gap-3 text-xs">
                <span className="w-8 shrink-0 text-fg-muted">{item.label}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-bg-secondary">
                  <span
                    className={`block h-full rounded-full transition-[width] duration-700 ease-out ${item.color}`}
                    style={{ width: `${Math.max(pct, value > 0 ? 2 : 0)}%` }}
                  />
                </span>
                <span className="w-28 shrink-0 text-right tabular-nums text-fg-muted">
                  {value.toLocaleString('zh-CN')} · {pct.toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function LoginLogsSection() {
  const [data, setData] = useState<LoginLogsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState('');
  const [ip, setIp] = useState('');
  const [query, setQuery] = useState({ username: '', ip: '' });
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: '20' });
    if (query.username) params.set('username', query.username);
    if (query.ip) params.set('ip', query.ip);
    try {
      const res = await fetch(`/api/console/login-logs?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) setData((await res.json()) as LoginLogsData);
    } catch {
      /* 查询失败保留上一次结果 */
    }
    setLoading(false);
  }, [page, query]);

  useEffect(() => {
    load();
  }, [load]);

  const search = () => {
    setPage(1);
    setQuery({ username: username.trim(), ip: ip.trim() });
  };
  const reset = () => {
    setUsername('');
    setIp('');
    setPage(1);
    setQuery({ username: '', ip: '' });
  };

  const list = data?.list ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / (data?.pageSize ?? 20)));

  return (
    <div className="rounded-lg border border-line bg-bg p-4 sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.25s' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <LogIn className="h-4 w-4 text-primary" />
          登录记录
        </h2>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded bg-emerald-50 px-2 py-1 font-medium text-emerald-600">
            今日成功 {data ? data.today.success.toLocaleString('zh-CN') : '--'}
          </span>
          <span className="rounded bg-red-50 px-2 py-1 font-medium text-red-500">
            今日失败 {data ? data.today.fail.toLocaleString('zh-CN') : '--'}
          </span>
        </div>
      </div>

      {/* 检索：按用户名 / IP 查全部历史 */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="按用户名查询"
          className="h-8 w-40 rounded border border-line bg-bg px-2.5 text-xs outline-none transition-colors duration-200 focus:border-primary"
        />
        <input
          value={ip}
          onChange={(e) => setIp(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="按 IP 查询"
          className="h-8 w-40 rounded border border-line bg-bg px-2.5 text-xs outline-none transition-colors duration-200 focus:border-primary"
        />
        <button
          type="button"
          onClick={search}
          className="h-8 rounded border border-primary bg-primary px-3 text-xs text-white transition-all duration-200 hover:bg-primary-hover active:scale-95"
        >
          查询
        </button>
        <button
          type="button"
          onClick={reset}
          className="h-8 rounded border border-line px-3 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
        >
          重置
        </button>
        {query.username || query.ip ? (
          <span className="text-[11px] text-fg-muted">
            检索条件：
            {query.username ? ` 用户名以「${query.username}」开头` : ''}
            {query.ip ? ` IP 以「${query.ip}」开头` : ''}
          </span>
        ) : null}
      </div>

      {loading && !data ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          正在加载登录记录...
        </p>
      ) : list.length === 0 ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          {query.username || query.ip ? '没有符合条件的登录记录' : '暂无登录记录'}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-muted">
              <tr className="border-b border-line">
                <th className="px-2 py-2 font-medium">状态</th>
                <th className="px-2 py-2 font-medium">账号</th>
                <th className="hidden px-2 py-2 font-medium sm:table-cell">方式</th>
                <th className="px-2 py-2 font-medium">IP</th>
                <th className="hidden px-2 py-2 font-medium md:table-cell">归属地</th>
                <th className="px-2 py-2 font-medium">时间</th>
              </tr>
            </thead>
            <tbody>
              {list.map((log) => (
                <tr
                  key={log.id}
                  className="border-b border-line/60 transition-colors last:border-0 hover:bg-bg-secondary/50"
                >
                  <td className="px-2 py-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] ${
                        log.success ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-500'
                      }`}
                      title={log.success ? '' : loginReasonLabel(log.reason)}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${log.success ? 'bg-emerald-500' : 'bg-red-400'}`}
                      />
                      {log.success ? '成功' : '失败'}
                    </span>
                  </td>
                  <td className="max-w-[12rem] truncate px-2 py-2" title={log.username}>
                    {log.username || '-'}
                  </td>
                  <td className="hidden px-2 py-2 text-xs text-fg-muted sm:table-cell">
                    {loginMethodLabel(log.method)}
                  </td>
                  <td className="px-2 py-2 font-mono text-xs text-fg-muted" title={log.userAgent || ''}>
                    {log.ip || '-'}
                  </td>
                  <td className="hidden px-2 py-2 text-xs text-fg-muted md:table-cell">
                    {log.ipLocation || '-'}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-xs text-fg-muted">
                    {new Date(log.createdAt).toLocaleString('zh-CN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 分页 */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
        <span>
          共 <span className="tabular-nums text-fg">{total.toLocaleString('zh-CN')}</span> 条 · 第 {page}/{totalPages} 页
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            上一页
          </button>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages || loading}
            className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      </div>
    </div>
  );
}


/* ═══════════ 路径浏览排行（原 page-views 插件能力） ═══════════ */

function PathsSection({ paths, totalPv }: { paths: TopPathItem[]; totalPv: number }) {
  const maxCount = Math.max(1, ...paths.map((p) => p.count || 0));
  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm sm:p-5 anim-fade-in-up" style={{ animationDelay: '0.2s' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Route className="h-4 w-4 text-primary" />
          全站累计路径排行 Top 20
        </h2>
        {totalPv > 0 && (
          <span className="rounded bg-bg-secondary px-2 py-1 text-xs text-fg-muted">
            全站累计 PV <span className="font-semibold tabular-nums text-fg">{totalPv.toLocaleString('zh-CN')}</span>
          </span>
        )}
      </div>
      {paths.length === 0 ? (
        <p className="mt-6 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">暂无路径浏览数据</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-muted">
              <tr className="border-b border-line">
                <th className="px-2 py-2 font-medium">路径</th>
                <th className="px-2 py-2 font-medium">浏览次数</th>
                <th className="hidden px-2 py-2 font-medium sm:table-cell">最近浏览</th>
              </tr>
            </thead>
            <tbody>
              {paths.map((p) => (
                <tr key={p.path || 'root'} className="border-b border-line/60 transition-colors last:border-0 hover:bg-bg-secondary/50">
                  <td className="max-w-[18rem] truncate px-2 py-2 font-mono text-xs" title={decodeRouteSlug(p.path)}>
                    {decodeRouteSlug(p.path) || '/'}
                  </td>
                  <td className="px-2 py-2 tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="w-12 text-right font-medium">{Number(p.count || 0).toLocaleString('zh-CN')}</span>
                      <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-bg-secondary md:block">
                        <span
                          className="block h-full rounded-full bg-primary/70"
                          style={{ width: `${Math.max(3, ((p.count || 0) / maxCount) * 100)}%` }}
                        />
                      </span>
                    </div>
                  </td>
                  <td className="hidden px-2 py-2 text-xs text-fg-muted sm:table-cell">
                    {p.lastViewedAt ? new Date(p.lastViewedAt).toLocaleString('zh-CN') : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════ 用户访问明细：谁访问了什么 ═══════════ */

interface VisitorItem {
  userId: string | null;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
  pv: number;
  pathCount: number;
  lastSeen: string | null;
  topPath: string;
  topPathPv: number;
}

interface UserVisitsData {
  days: number;
  scope?: 'frontend' | 'console';
  totals: { pv: number; visitors: number; anonymousPv: number };
  /** 命中的访客总数（visitors 只含访问量前 100 个） */
  visitorTotal?: number;
  visitors: VisitorItem[];
}

interface VisitorPath {
  path: string;
  count: number;
  lastSeen: string | null;
}

/** 匿名访客在列表里的 key */
const ANONYMOUS_KEY = '__anonymous__';

function VisitorsSection() {
  const [data, setData] = useState<UserVisitsData | null>(null);
  const [loading, setLoading] = useState(true);
  // 访问范围：前台页面 / 后台页面（含个人中心、登录注册等）
  const [scope, setScope] = useState<'frontend' | 'console'>('frontend');
  const [keyword, setKeyword] = useState('');
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [paths, setPaths] = useState<VisitorPath[]>([]);
  const [pathsLoading, setPathsLoading] = useState(false);

  // 访客检索防抖：用户多时用来按昵称 / 用户名定位
  useEffect(() => {
    const timer = setTimeout(() => setTerm(keyword.trim()), 350);
    return () => clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSelected(null);
    setPaths([]);
    (async () => {
      try {
        const res = await fetch(
          `/api/console/stats/user-visits?scope=${scope}&q=${encodeURIComponent(term)}`
        );
        const json = (await res.json()) as UserVisitsData;
        if (!alive) return;
        setData(json);
        const first = json.visitors?.[0];
        if (first) setSelected(first.userId ?? ANONYMOUS_KEY);
      } catch { /* 保持空态 */ }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [scope, term]);

  // 选中访客后取他的路径明细
  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setPathsLoading(true);
    const who = selected === ANONYMOUS_KEY ? 'anonymous=1' : `userId=${encodeURIComponent(selected)}`;
    fetch(`/api/console/stats/user-visits?${who}&scope=${scope}`)
      .then((res) => res.json())
      .then((json) => {
        if (alive) setPaths(json.paths ?? []);
      })
      .catch(() => {
        if (alive) setPaths([]);
      })
      .finally(() => {
        if (alive) setPathsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selected, scope]);

  const visitors = data?.visitors ?? [];
  const active = visitors.find((v) => (v.userId ?? ANONYMOUS_KEY) === selected) ?? null;
  const maxCount = Math.max(1, ...paths.map((p) => p.count));

  return (
    <div className="rounded-lg border border-line bg-bg p-4 anim-fade-in-up sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4 text-primary" />
          用户访问明细
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded border border-line p-0.5">
            {(
              [
                { key: 'frontend', label: '前台页面' },
                { key: 'console', label: '后台页面' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setScope(item.key)}
                className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                  scope === item.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜昵称 / 用户名"
              className="w-40 rounded border border-line bg-bg py-1.5 pl-8 pr-2 text-xs outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <span className="rounded bg-bg-secondary px-2 py-1 text-xs text-fg-muted">
            近 {data?.days ?? 30} 天 · 已排除机器人
          </span>
        </div>
      </div>

      {loading ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-[17rem_1fr]">
          <div className="skeleton h-64 w-full" />
          <div className="skeleton h-64 w-full" />
        </div>
      ) : visitors.length === 0 ? (
        <p className="mt-4 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          {term
            ? `没有匹配「${term}」的访客`
            : `近 ${data?.days ?? 30} 天还没有${scope === 'console' ? '后台' : '前台'}访问记录`}
        </p>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[17rem_1fr]">
          {/* 访客列表：登录用户 + 匿名访客 */}
          <div className="min-w-0">
            <p className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-fg-muted">
              <span>
                共 {(data?.visitorTotal ?? visitors.length).toLocaleString('zh-CN')} 人
                {term ? '（搜索结果）' : ''}
              </span>
              {(data?.visitorTotal ?? 0) > visitors.length && (
                <span title="按访问量倒序，只展示前 100 人">显示前 {visitors.length} 人</span>
              )}
            </p>
            <ul className="max-h-80 space-y-1 overflow-y-auto pr-1 [scrollbar-width:thin]">
            {visitors.map((v) => {
              const key = v.userId ?? ANONYMOUS_KEY;
              const on = key === selected;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => setSelected(key)}
                    className={`flex w-full items-center gap-2 rounded border px-2.5 py-2 text-left transition-all duration-200 active:scale-[0.99] ${
                      on
                        ? 'border-primary/40 bg-primary/5'
                        : 'border-line hover:border-primary/30 hover:bg-bg-secondary/50'
                    }`}
                  >
                    {v.avatar ? (
                      <img src={v.avatar} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-bg-secondary text-[11px] font-semibold text-fg-muted">
                        {(v.displayName || v.username || '匿').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{v.displayName || v.username || '匿名访客'}</span>
                      <span className="block truncate text-[11px] text-fg-muted">
                        {v.userId ? `@${v.username ?? '已删除用户'}` : '未登录访客'} · {v.pathCount} 个页面
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-fg-muted">{v.pv}</span>
                  </button>
                </li>
              );
            })}
            </ul>
          </div>

          {/* 选中访客的访问路径 */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
              <p className="truncate text-sm">
                {active ? active.displayName || active.username || '匿名访客' : '-'}
                <span className="ml-1.5 text-xs text-fg-muted">
                  {active ? `${active.pathCount} 个页面 · ${active.pv} 次访问` : ''}
                </span>
              </p>
              {active?.lastSeen && (
                <span className="text-xs text-fg-muted">最近 {new Date(active.lastSeen).toLocaleString('zh-CN')}</span>
              )}
            </div>

            {pathsLoading ? (
              <div className="mt-3 space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton h-8 w-full" />
                ))}
              </div>
            ) : paths.length === 0 ? (
              <p className="mt-6 rounded border border-dashed border-line px-4 py-6 text-center text-xs text-fg-muted">
                没有可展示的访问路径
              </p>
            ) : (
              <div className="mt-2 max-h-72 overflow-auto [scrollbar-width:thin]">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-fg-muted">
                    <tr className="border-b border-line">
                      <th className="px-2 py-2 font-medium">访问路径</th>
                      <th className="px-2 py-2 font-medium">次数</th>
                      <th className="hidden px-2 py-2 font-medium sm:table-cell">最近</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paths.map((p) => (
                      <tr
                        key={p.path || 'root'}
                        className="border-b border-line/60 transition-colors last:border-0 hover:bg-bg-secondary/50"
                      >
                        <td className="max-w-[16rem] truncate px-2 py-2 font-mono text-xs" title={decodeRouteSlug(p.path)}>
                          {decodeRouteSlug(p.path) || '/'}
                        </td>
                        <td className="px-2 py-2 tabular-nums">
                          <div className="flex items-center gap-2">
                            <span className="w-10 text-right font-medium">{p.count}</span>
                            <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-bg-secondary md:block">
                              <span
                                className="block h-full rounded-full bg-primary/70"
                                style={{ width: `${Math.max(4, (p.count / maxCount) * 100)}%` }}
                              />
                            </span>
                          </div>
                        </td>
                        <td className="hidden px-2 py-2 text-xs text-fg-muted sm:table-cell">
                          {p.lastSeen ? new Date(p.lastSeen).toLocaleString('zh-CN') : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════ 所有访问记录：原始明细，全字段搜索 ═══════════ */

interface VisitRow {
  id: string;
  path: string;
  userId: string | null;
  username: string | null;
  displayName: string | null;
  avatar: string | null;
  ip: string | null;
  location: string | null;
  userAgent: string | null;
  referer: string | null;
  /** 本次访问文档的 HTTP 状态码（浏览器上报，未知为 null） */
  status: number | null;
  isBot: boolean;
  createdAt: string;
}

interface VisitLogsData {
  scope: string;
  total: number;
  page: number;
  pageSize: number;
  list: VisitRow[];
}

const VISIT_PAGE_SIZE = 20;

function VisitLogsSection({ refreshKey }: { refreshKey: number }) {
  const [scope, setScope] = useState<'frontend' | 'console'>('frontend');
  const [keyword, setKeyword] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<VisitLogsData | null>(null);
  const [loading, setLoading] = useState(true);

  // 输入防抖：停止输入 350ms 后才检索
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(keyword.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(
          `/api/console/stats/visits?scope=${scope}&q=${encodeURIComponent(term)}&page=${page}&pageSize=${VISIT_PAGE_SIZE}`
        );
        const json = (await res.json()) as VisitLogsData;
        if (alive) setData(json);
      } catch {
        if (alive) setData(null);
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [scope, term, page, refreshKey]);

  const list = data?.list ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / VISIT_PAGE_SIZE));

  return (
    <div className="rounded-lg border border-line bg-bg p-4 anim-fade-in-up sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <FileText className="h-4 w-4 text-primary" />
          所有访问记录
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded border border-line p-0.5">
            {(
              [
                { key: 'frontend', label: '前台' },
                { key: 'console', label: '后台' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setScope(item.key);
                  setPage(1);
                }}
                className={`rounded px-2.5 py-1 text-xs transition-all duration-200 active:scale-95 ${
                  scope === item.key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜路径 / 用户 / IP / 归属地 / UA / 来源"
              className="w-56 rounded border border-line bg-bg py-1.5 pl-8 pr-2 text-xs outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20 sm:w-72"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="mt-4 space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton h-9 w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <p className="mt-4 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          {term ? `没有匹配「${term}」的记录` : '暂无访问记录'}
        </p>
      ) : (
        <>
          <div className="mt-3 overflow-x-auto [scrollbar-width:thin]">
            <table className="w-full min-w-[60rem] text-sm">
              <thead className="text-left text-xs text-fg-muted">
                <tr className="border-b border-line">
                  <th className="whitespace-nowrap px-2 py-2 font-medium">时间</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">路径</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">状态</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">访客</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">IP · 归属地</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">来源</th>
                  <th className="whitespace-nowrap px-2 py-2 font-medium">UA</th>
                </tr>
              </thead>
              <tbody>
                {list.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-line/60 transition-colors last:border-0 hover:bg-bg-secondary/50"
                  >
                    <td className="whitespace-nowrap px-2 py-2 text-xs text-fg-muted">
                      {new Date(row.createdAt).toLocaleString('zh-CN')}
                    </td>
                    <td className="max-w-[22rem] truncate px-2 py-2 font-mono text-xs" title={decodeRouteSlug(row.path)}>
                      {decodeRouteSlug(row.path) || '/'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">
                      {row.status == null ? (
                        <span className="text-xs text-fg-muted">-</span>
                      ) : (
                        <span
                          className={`inline-block rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                            row.status >= 500
                              ? 'bg-red-50 text-red-600'
                              : row.status >= 400
                                ? 'bg-amber-50 text-amber-600'
                                : row.status >= 300
                                  ? 'bg-sky-50 text-sky-600'
                                  : 'bg-emerald-50 text-emerald-600'
                          }`}
                          title="本次访问文档的 HTTP 状态码"
                        >
                          {row.status}
                        </span>
                      )}
                    </td>
                    <td className="max-w-[12rem] truncate px-2 py-2 text-xs" title={row.username ? `@${row.username}` : ''}>
                      {row.displayName || row.username || '匿名访客'}
                      {row.displayName && row.username && row.userId && (
                        <Link
                          href={`/console/system/users?user=${row.userId}`}
                          className="ml-1 text-[11px] text-fg-muted underline-offset-2 transition-colors duration-200 hover:text-primary hover:underline"
                        >
                          @{row.username}
                        </Link>
                      )}
                      {row.isBot && (
                        <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-600">
                          机器人
                        </span>
                      )}
                    </td>
                    <td className="max-w-[14rem] truncate px-2 py-2 text-xs text-fg-muted">
                      {row.ip || '-'}
                      {row.location ? ` · ${row.location}` : ''}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs text-fg-muted">
                      {row.referer ? row.referer.replace(/^https?:\/\//, '') : '直接访问'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-[11px] text-fg-muted">
                      {row.userAgent || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
            <span>
              共 {total.toLocaleString('zh-CN')} 条 · 第 {page}/{totalPages} 页
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                上一页
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-line px-2.5 py-1 transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════ 机器人访问：爬虫总量、种类与抓取页面 ═══════════ */

interface BotSpecies {
  name: string;
  pv: number;
  uaCount: number;
}

interface BotData {
  days: number;
  botPv: number;
  humanPv: number;
  botRate: number;
  lastSeen: string | null;
  species: BotSpecies[];
  paths: { path: string; pv: number }[];
}

function BotsSection({ days }: { days: number }) {
  const [data, setData] = useState<BotData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/console/stats/bots?days=${days}`);
        const json = (await res.json()) as BotData;
        if (alive) setData(json);
      } catch {
        if (alive) setData(null);
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [days]);

  const species = data?.species ?? [];
  const paths = data?.paths ?? [];
  const maxSpecies = Math.max(1, ...species.map((s) => s.pv));

  return (
    <div className="rounded-xl border border-line bg-bg p-4 shadow-sm anim-fade-in-up sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Bot className="h-4 w-4 text-primary" />
          机器人访问
        </h2>
        <span className="rounded bg-bg-secondary px-2 py-1 text-xs text-fg-muted">
          近 {days} 天 · 仅前台 · 不计入 PV / UV
        </span>
      </div>

      {loading ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-20 w-full" />
          ))}
        </div>
      ) : !data || data.botPv === 0 ? (
        <p className="mt-4 rounded border border-dashed border-line px-4 py-8 text-center text-sm text-fg-muted">
          近 {days} 天没有机器人访问
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg border border-line bg-bg-secondary/40 p-3">
              <p className="text-xs text-fg-muted">机器人 PV</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{data.botPv.toLocaleString('zh-CN')}</p>
            </div>
            <div className="rounded-lg border border-line bg-bg-secondary/40 p-3">
              <p className="text-xs text-fg-muted">占全部访问</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{(data.botRate * 100).toFixed(1)}%</p>
            </div>
            <div className="rounded-lg border border-line bg-bg-secondary/40 p-3">
              <p className="text-xs text-fg-muted">爬虫种类</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{species.length}</p>
            </div>
            <div className="rounded-lg border border-line bg-bg-secondary/40 p-3">
              <p className="text-xs text-fg-muted">最近抓取</p>
              <p className="mt-1 text-sm font-medium">
                {data.lastSeen ? new Date(data.lastSeen).toLocaleString('zh-CN') : '-'}
              </p>
            </div>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-medium text-fg-muted">爬虫排行</p>
              <ul className="space-y-1.5">
                {species.map((s) => (
                  <li key={s.name} className="flex items-center gap-2 text-sm">
                    <span className="w-24 shrink-0 truncate" title={s.name}>
                      {s.name}
                    </span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg-secondary">
                      <span
                        className="block h-full rounded-full bg-primary/70"
                        style={{ width: `${Math.max(4, (s.pv / maxSpecies) * 100)}%` }}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right text-xs tabular-nums text-fg-muted">
                      {s.pv.toLocaleString('zh-CN')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-fg-muted">抓取最多的页面</p>
              <ul className="space-y-1">
                {paths.map((p) => (
                  <li
                    key={p.path || 'root'}
                    className="flex items-center justify-between gap-3 rounded border border-line/60 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono" title={decodeRouteSlug(p.path)}>
                      {decodeRouteSlug(p.path) || '/'}
                    </span>
                    <span className="shrink-0 tabular-nums text-fg-muted">{p.pv}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
