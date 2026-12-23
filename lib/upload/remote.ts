// lib/upload/remote.ts — 按 URL 下载远程文件（SSRF 安全 + 体积上限）
// 附件页的「URL 下载」用它把外部资源抓回来，之后仍走 acceptUpload → storeUpload 统一校验落库。
// 地址校验复用友链的 assertPublicHttpUrl：拒绝内网 / 回环 / 保留地址，每一跳重定向都重新校验。
import 'server-only';
import { assertPublicHttpUrl } from '@/lib/link/safe-fetch';

/** 下载超时：远端慢不能把请求一直挂住 */
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** 最多跟随 3 次重定向 */
const MAX_REDIRECTS = 3;
const USER_AGENT = 'Mozilla/5.0 (compatible; RainyNestBot/1.0; +https://github.com/rainynest) upload';

export interface RemoteFile {
  buffer: Buffer;
  /** 从 Content-Disposition 或地址路径推断的文件名 */
  filename: string;
  /** 响应头里的 MIME，仅作参考，真实类型由 acceptUpload 内容嗅探决定 */
  mimeType: string;
  /** 跟随重定向后的最终地址 */
  finalUrl: string;
}

/** 从 Content-Disposition 或路径里取文件名，取不到时用 fallback */
function resolveFilename(finalUrl: string, disposition: string | null): string {
  const encoded = disposition?.match(/filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i);
  if (encoded?.[2]) {
    try {
      return decodeURIComponent(encoded[2].trim().replace(/^"|"$/g, ''));
    } catch {
      /* 编码不合法时继续走普通 filename */
    }
  }
  const plain = disposition?.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plain?.[1]) return plain[1].trim();
  try {
    const name = decodeURIComponent(new URL(finalUrl).pathname.split('/').filter(Boolean).pop() ?? '');
    if (name) return name;
  } catch {
    /* 地址异常时用默认名 */
  }
  return 'download';
}

/** 按上限读取响应体，超过上限直接报错（不做截断，截断后文件必然损坏） */
async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/** 下载远程文件：校验地址 → 手动跟随重定向 → 限体积读取 */
export async function fetchRemoteFile(rawUrl: string, maxBytes: number): Promise<RemoteFile> {
  let current = await assertPublicHttpUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { 'user-agent': USER_AGENT, accept: '*/*' },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('重定向缺少 Location 响应头');
      if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多');
      current = await assertPublicHttpUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) throw new Error(`远端返回 ${response.status}`);

    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > maxBytes) {
      throw new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
    }

    const buffer = await readLimited(response, maxBytes);
    if (buffer.length === 0) throw new Error('远端返回了空文件');
    return {
      buffer,
      filename: resolveFilename(current.toString(), response.headers.get('content-disposition')),
      mimeType: (response.headers.get('content-type') ?? '').split(';')[0].trim(),
      finalUrl: current.toString(),
    };
  }
  throw new Error('重定向次数过多');
}
