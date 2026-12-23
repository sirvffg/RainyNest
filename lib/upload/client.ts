// lib/upload/client.ts — 浏览器端统一上传（XHR，支持可选进度回调）
// 所有前端上传都走这里：统一错误解析、可选百分比进度、可选取消。
// 超过 CHUNK_THRESHOLD 的文件自动切分为分片上传（/api/upload/chunk），
// 避免网关或代理把大请求直接切断；小文件仍是单请求直传。

export interface UploadOptions {
  /** 上传接口，默认 /api/upload；评论图片用 /api/comments/upload */
  endpoint?: string;
  /** 可选进度回调：0-100 */
  onProgress?: (percent: number) => void;
  /** 可选取消信号 */
  signal?: AbortSignal;
  /** 可选可见性：private 时后端要求签名地址访问 */
  visibility?: 'public' | 'private';
  /** 是否禁用分片（评论图片等场景） */
  disableChunk?: boolean;
  /** 指定首选存储库（StoragePolicy.id）；不传则用该场景配置的库，再按优先级（0 最高）自动选 */
  policyId?: string | null;
  /** 上传场景：gallery / friend_link / moment / post 决定本地根目录库的归档子目录 */
  scene?: 'attachment' | 'gallery' | 'friend_link' | 'moment' | 'post';
  /** 场景目录名：相册上传传相册名称 */
  folder?: string;
}

export interface UploadResult {
  url: string;
  storage?: string;
  width?: number | null;
  height?: number | null;
}

/** 分片阈值：超过该大小自动改走分片上传 */
const CHUNK_THRESHOLD = 8 * 1024 * 1024;
/** 单个分片大小 */
const CHUNK_SIZE = 8 * 1024 * 1024;

function readError(text: string, status: number): string {
  try {
    const data = JSON.parse(text) as { error?: string; message?: string };
    if (data?.error || data?.message) return String(data.error || data.message);
  } catch {
    /* 非 JSON 响应体 */
  }
  return `上传失败 (${status})`;
}

interface XhrResult {
  status: number;
  text: string;
}

/** 发送一个 multipart 请求，按已传输字节回报进度 */
function postForm(
  url: string,
  form: FormData,
  onProgress: ((loaded: number, total: number) => void) | undefined,
  signal?: AbortSignal
): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (event) => {
      if (!onProgress || !event.lengthComputable) return;
      onProgress(event.loaded, event.total);
    };
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new Error('网络异常，上传失败'));
    xhr.onabort = () => reject(new Error('已取消上传'));
    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}

function randomId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, '');
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** 把存储库与场景写进表单：服务端据此决定目标存储后端与本地归档目录 */
function appendStorage(form: FormData, options: UploadOptions): void {
  if (options.policyId) form.append('policyId', options.policyId);
  if (options.scene && options.scene !== 'attachment') form.append('scene', options.scene);
  if (options.folder) form.append('folder', options.folder);
}

/** 单请求直传 */
async function uploadSingle(file: File, options: UploadOptions): Promise<UploadResult> {
  const form = new FormData();
  form.append('file', file);
  if (options.visibility === 'private') form.append('visibility', 'private');
  appendStorage(form, options);

  const result = await postForm(
    options.endpoint ?? '/api/upload',
    form,
    (loaded, total) => {
      // 传输完成后再等服务器落盘，这里最多到 99%
      options.onProgress?.(Math.min(99, Math.round((loaded / total) * 100)));
    },
    options.signal
  );

  if (result.status >= 200 && result.status < 300) {
    try {
      const data = JSON.parse(result.text) as UploadResult;
      if (data?.url) {
        options.onProgress?.(100);
        return data;
      }
    } catch {
      /* 响应体不是 JSON */
    }
    throw new Error('上传响应格式异常');
  }
  throw new Error(readError(result.text, result.status));
}

/** 分片上传：逐片发送，最后一片由服务端拼接并返回正式地址 */
async function uploadChunked(file: File, options: UploadOptions): Promise<UploadResult> {
  const uploadId = randomId();
  const total = Math.ceil(file.size / CHUNK_SIZE);
  let uploaded = 0;

  for (let index = 0; index < total; index++) {
    const start = index * CHUNK_SIZE;
    const end = Math.min(file.size, start + CHUNK_SIZE);
    const form = new FormData();
    form.append('uploadId', uploadId);
    form.append('index', String(index));
    form.append('total', String(total));
    form.append('filename', file.name);
    form.append('mimeType', file.type || 'application/octet-stream');
    form.append('size', String(file.size));
    if (options.visibility === 'private') form.append('visibility', 'private');
    appendStorage(form, options);
    form.append('chunk', file.slice(start, end), `chunk-${index}`);

    let result: XhrResult;
    try {
      result = await postForm(
        '/api/upload/chunk',
        form,
        (loaded) => {
          if (!options.onProgress) return;
          const percent = Math.min(99, Math.round(((uploaded + loaded) / file.size) * 100));
          options.onProgress(percent);
        },
        options.signal
      );
    } catch (err) {
      // 用户取消 / 网络中断：通知服务端丢弃已上传分片，避免占磁盘
      void postForm(`/api/upload/chunk`, buildAbortForm(uploadId), undefined).catch(() => {});
      throw err;
    }

    uploaded = end;
    if (result.status < 200 || result.status >= 300) {
      void postForm(`/api/upload/chunk`, buildAbortForm(uploadId), undefined).catch(() => {});
      throw new Error(readError(result.text, result.status));
    }

    if (index === total - 1) {
      try {
        const data = JSON.parse(result.text) as UploadResult;
        if (data?.url) {
          options.onProgress?.(100);
          return data;
        }
      } catch {
        /* 响应体不是 JSON */
      }
      throw new Error('分片上传响应格式异常');
    }
  }
  throw new Error('分片上传未完成');
}

function buildAbortForm(uploadId: string): FormData {
  const form = new FormData();
  form.append('uploadId', uploadId);
  form.append('abort', '1');
  return form;
}

export function uploadFile(file: File, options: UploadOptions = {}): Promise<UploadResult> {
  if (!options.disableChunk && !options.endpoint && file.size > CHUNK_THRESHOLD) {
    return uploadChunked(file, options);
  }
  return uploadSingle(file, options);
}
