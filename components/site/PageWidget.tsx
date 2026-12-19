// components/site/PageWidget.tsx — 主题/页面里直接使用页面小组件
// 服务端组件，按 tag 渲染已注册的 <rn-*> 小组件（内置或插件注册）
// 用法：<PageWidget tag="rn-posts" attrs={{ limit: 3 }} />
import { pageWidgetCss, renderPageWidget } from '@/lib/widgets/page-widgets';

interface Props {
  /** 小组件标签，如 rn-posts */
  tag: string;
  /** 组件属性，等价于 HTML 里的标签属性 */
  attrs?: Record<string, string | number | undefined>;
  className?: string;
}

export default async function PageWidget({ tag, attrs, className }: Props) {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value !== undefined) normalized[key] = String(value);
  }

  const html = await renderPageWidget(tag, normalized);
  if (!html) return null;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: pageWidgetCss() }} />
      <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}
