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
