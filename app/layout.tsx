import type { Metadata } from 'next';
import 'katex/dist/katex.min.css';
import './globals.css';
import '@momark/theme/aemeath.css';
import { getSiteSetting, parseSiteVerifications } from '@/lib/site';
import { socialMeta } from '@/lib/seo/meta';
import { getActiveTheme } from '@/lib/theme';
import AnalyticsBeacon from '@/components/analytics/AnalyticsBeacon';
import PluginHead from '@/components/layout/PluginHead';
import GlobalTooltip from '@/components/shared/GlobalTooltip';
import WechatShare from '@/components/share/WechatShare';
import WecomShare from '@/components/share/WecomShare';
import DingtalkShare from '@/components/share/DingtalkShare';
import { Suspense } from 'react';

export async function generateMetadata(): Promise<Metadata> {
  // 只查站点设置：主题配置与标题无关，少一次查询让 <title> 更早输出
  const site = await getSiteSetting();
  const url = site?.url || 'http://localhost:3000';
  // 站点验证：google / yandex 走 Next 专用字段，其余按 meta name 原样输出
  const verifications = parseSiteVerifications(site?.siteVerifications);
  const {
    'google-site-verification': googleVerify,
    'yandex-verification': yandexVerify,
    ...otherVerifications
  } = verifications;

  return {
    metadataBase: new URL(url),
    title: {
      default: site?.title || 'RainyNest',
      template: `%s | ${site?.title || 'RainyNest'}`,
    },
    description: site?.description,
    // SEO 基本：屏蔽搜索引擎时为所有页面输出 robots noindex（对齐 Halo 的 Block spiders）
    robots: site?.seoBlockSpiders ? { index: false, follow: false, nocache: true } : undefined,
    // SEO 基本：站点关键词（逗号分隔原样输出，留空不输出）
    keywords: site?.keywords?.trim() || undefined,
    verification: {
      google: googleVerify || undefined,
      yandex: yandexVerify || undefined,
      other: Object.keys(otherVerifications).length ? otherVerifications : undefined,
    },
    ...socialMeta(site, { title: site.title, description: site.description || undefined }),
    // 站点图标统一走 /favicon.webp：内联 data URI 阅读器 CSP 不认，本地 /uploads/favicon.* 也归一到固定地址
    icons: site?.favicon
      ? {
          icon:
            site.favicon.startsWith('data:') || site.favicon.startsWith('/uploads/favicon.')
              ? '/favicon.webp'
              : site.favicon,
        }
      : undefined,
  };
}

export const viewport = {
  colorScheme: 'light',
};

// RSS / Atom 自动发现：直接写进 head，避免子页面设置 canonical 时连带覆盖 alternates
async function FeedLinks() {
  const site = await getSiteSetting();
  if (site?.enableRss === false) return null;
  const base = (site?.url || 'http://localhost:3000').replace(/\/+$/, '');
  const title = site?.title || 'RainyNest';
  return (
    <>
      <link rel="alternate" type="application/rss+xml" title={`${title} RSS`} href={`${base}/rss.xml`} />
      <link rel="alternate" type="application/atom+xml" title={`${title} Atom`} href={`${base}/atom.xml`} />
    </>
  );
}

// 主题 CSS 变量（动态生成，SSR 内联注入）
async function ThemeStyle() {
  const theme = await getActiveTheme();
  const cssVars = theme?.cssVars || {};
  const varLines = Object.entries(cssVars)
    .map(([k, v]) => `${k}: ${v};`)
    .join('\n  ');

  return (
    <>
      <link rel="stylesheet" href={`/themes/${theme?.slug || 'default'}/theme.css`} />
      {varLines && (
        <style id="theme-dynamic-vars">{`:root {\n  ${varLines}\n}`}</style>
      )}
      {theme?.customCss && <style id="theme-custom-css">{theme.customCss}</style>}
      {theme?.customJs && <script id="theme-custom-js" dangerouslySetInnerHTML={{ __html: theme.customJs }} />}
    </>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <Suspense fallback={null}>
          <ThemeStyle />
        </Suspense>
        <Suspense fallback={null}>
          <FeedLinks />
        </Suspense>
        {/* 插件 injectHead 扩展点（站长验证 meta、代码高亮 CSS 等） */}
        <Suspense fallback={null}>
          <PluginHead />
        </Suspense>
      </head>
      <body className="min-h-screen antialiased">
        {children}
        {/* 全站统一悬浮提示：接管所有 title 原生提示 */}
        <GlobalTooltip />
        {/* 微信公众号自定义分享：非微信内置浏览器里自动空转 */}
        <WechatShare />
        {/* 企业微信 / 钉钉自定义分享：UA 不含 wxwork / DingTalk 时自动空转 */}
        <WecomShare />
        <DingtalkShare />
        <Suspense fallback={null}>
          <AnalyticsBeacon />
        </Suspense>
      </body>
    </html>
  );
}
