// app/[verifyFile]/route.ts — 站点根目录验证文件
// 允许匿名：搜索引擎（Google / 百度 / 必应 / Yandex）抓取该文件完成站点归属验证，
// 内容本身就是公开验证串，不含任何隐私信息，因此不需要登录也不需要权限校验。
// 只按文件名精确匹配后台配置的文件，未配置的文件名一律 404，不会暴露站点其他内容。
import { getSiteSetting, parseVerificationFiles, VERIFICATION_FILE_NAME_RE } from '@/lib/site';

export const runtime = 'nodejs';

/** 按扩展名决定 Content-Type：验证文件多为 HTML / XML / 纯文本 */
function contentTypeOf(name: string): string {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (ext === '.html' || ext === '.htm') return 'text/html; charset=utf-8';
  if (ext === '.xml') return 'application/xml; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

type Ctx = { params: Promise<{ verifyFile: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { verifyFile } = await params;
  let name = verifyFile;
  try {
    name = decodeURIComponent(name);
  } catch {
    return new Response('Not Found', { status: 404 });
  }
  // 只接受单段文件名：含 / 或非法字符直接 404，防路径穿越
  name = name.replace(/^\/+/, '');
  if (!VERIFICATION_FILE_NAME_RE.test(name)) return new Response('Not Found', { status: 404 });

  const site = await getSiteSetting();
  const file = parseVerificationFiles(site.siteVerificationFiles).find((item) => item.name === name);
  if (!file) return new Response('Not Found', { status: 404 });

  return new Response(file.content, {
    status: 200,
    headers: {
      'Content-Type': contentTypeOf(name),
      'Cache-Control': 'public, max-age=300',
    },
  });
}
