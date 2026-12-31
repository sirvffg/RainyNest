// components/seo/JsonLd.tsx — 结构化数据（服务端组件）
// 总开关关闭时不输出任何 ld+json；`<` 转义防止 `</script>` 提前闭合造成注入
import { getSiteSetting } from '@/lib/site';

export default async function JsonLd({
  data,
}: {
  data: Record<string, unknown> | Record<string, unknown>[];
}) {
  const site = await getSiteSetting();
  if (site.enableStructuredData === false) return null;
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
