import type { Metadata } from 'next';
import 'katex/dist/katex.min.css';
import './globals.css';
import '@momark/theme/aemeath.css';
import { getSiteSetting } from '@/lib/site';
import { getActiveTheme } from '@/lib/theme';
import AnalyticsBeacon from '@/components/analytics/AnalyticsBeacon';
import PluginHead from '@/components/layout/PluginHead';
import GlobalTooltip from '@/components/shared/GlobalTooltip';
import { Suspense } from 'react';

export async function generateMetadata(): Promise<Metadata> {
  // 只查站点设置：主题配置与标题无关，少一次查询让 <title> 更早输出
  const site = await getSiteSetting();
  const url = site?.url || 'http://localhost:3000';

  return {
    metadataBase: new URL(url),
    title: {
      default: site?.title || 'RainyNest',
      template: `%s | ${site?.title || 'RainyNest'}`,
    },
    description: site?.description,
    keywords: site?.keywords?.split(',').map((s) => s.trim()).filter(Boolean) || [],
    verification: {
      google: site?.googleVerification || undefined,
      other: site?.baiduVerification ? { baidu: site.baiduVerification } : undefined,
    },
    openGraph: {
      type: 'website',
      siteName: site?.title || 'RainyNest',
      url,
    },
    alternates: {
      types: {
        'application/rss+xml': [{ url: `${url}/rss.xml`, title: `${site?.title || 'RainyNest'} RSS` }],
        'application/atom+xml': [{ url: `${url}/atom.xml`, title: `${site?.title || 'RainyNest'} Atom` }],
      },
    },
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
        {/* 插件 injectHead 扩展点（站长验证 meta、代码高亮 CSS 等） */}
        <Suspense fallback={null}>
          <PluginHead />
        </Suspense>
      </head>
      <body className="min-h-screen antialiased">
        {children}
        {/* 全站统一悬浮提示：接管所有 title 原生提示 */}
        <GlobalTooltip />
        <Suspense fallback={null}>
          <AnalyticsBeacon />
        </Suspense>
      </body>
    </html>
  );
}
