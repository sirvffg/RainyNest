// lib/upload/providers/types.ts — 内置对象存储驱动（各家原生接口）的公共类型
// 每个驱动负责：声明配置字段（后台按字段渲染表单）、校验配置、创建可上传/删除的实例。
export interface StorageDriverField {
  key: string;
  label: string;
  /** text 普通文本 | password 密钥（保存后不回显） | select 下拉 | multiselect 多选（逗号分隔存储） | number 数字 */
  type?: 'text' | 'password' | 'select' | 'multiselect' | 'number';
  placeholder?: string;
  help?: string;
  required?: boolean;
  /** 密钥字段：接口只返回空字符串，编辑时留空表示保留原值 */
  secret?: boolean;
  options?: { value: string; label: string }[];
  defaultValue?: string;
}

export type StorageConfig = Record<string, string>;

export interface AttachmentUploadInput {
  filename: string;
  mimeType: string;
  size: number;
  buffer: Uint8Array;
}

export interface AttachmentStorageResult {
  url: string;
}

export interface StorageProviderInstance {
  name: string;
  upload: (input: AttachmentUploadInput) => Promise<AttachmentStorageResult>;
  delete?: (urlOrId: string) => Promise<boolean>;
}

export interface StorageDriver {
  key: string;
  label: string;
  description: string;
  /** 新建 / 编辑表单字段 */
  fields: StorageDriverField[];
  /** 必填校验：通过返回 null，失败返回错误文案 */
  validate: (config: StorageConfig) => string | null;
  create: (config: StorageConfig) => StorageProviderInstance;
}
