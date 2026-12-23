// lib/upload/errors.ts — 上传链路共用错误类型（无依赖的叶子模块）
// 单独成文件：service 与 accept 互相引用时，这里的类不会因模块循环而取不到。
export class UploadQuotaError extends Error {
  /** 固定 code，跨模块判断时优先用它而不是 instanceof */
  readonly code = 'UPLOAD_QUOTA';

  constructor(message: string) {
    super(message);
    this.name = 'UploadQuotaError';
  }
}

/** 判断是否是配额超限错误 */
export function isQuotaError(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'UPLOAD_QUOTA';
}

/** 超过当前存储策略的单文件上限：由调用方按错误码 UPLOAD_SIZE_LIMIT 转成 400 响应 */
export class UploadSizeLimitError extends Error {
  /** 固定 code，跨模块判断时优先用它而不是 instanceof */
  readonly code = 'UPLOAD_SIZE_LIMIT';

  constructor(message: string) {
    super(message);
    this.name = 'UploadSizeLimitError';
  }
}

/** 目标存储后端写入失败：不会自动换到其它后端，由调用方按错误码 UPLOAD_PROVIDER 转成 502 */
export class UploadProviderError extends Error {
  /** 固定 code，跨模块判断时优先用它而不是 instanceof */
  readonly code = 'UPLOAD_PROVIDER';

  constructor(message: string) {
    super(message);
    this.name = 'UploadProviderError';
  }
}

/** 存储策略限制的文件类型：由调用方按错误码 UPLOAD_TYPE_NOT_ALLOWED 转成 400 */
export class UploadTypeNotAllowedError extends Error {
  /** 固定 code，跨模块判断时优先用它而不是 instanceof */
  readonly code = 'UPLOAD_TYPE_NOT_ALLOWED';

  constructor(message: string) {
    super(message);
    this.name = 'UploadTypeNotAllowedError';
  }
}
