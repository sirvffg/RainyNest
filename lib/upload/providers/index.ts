// lib/upload/providers/index.ts — 内置对象存储驱动注册表
// 每家云厂商都用自己的原生签名接口：阿里云 OSS V1 签名、腾讯云 COS 原生签名、
// 华为云 OBS 与雨云对象存储走 S3 V4 签名；本地磁盘同样是可配置驱动，可建多条策略。
// 后台新建策略时按驱动声明的字段渲染表单。
import 'server-only';
import { createCosProvider } from './cos';
import { createLocalProvider, normalizeLocalSubdir } from './local';
import { createOssProvider } from './oss';
import { createS3Provider } from './s3v4';
import type { StorageConfig, StorageDriver, StorageDriverField, StorageProviderInstance } from './types';

export type { StorageConfig, StorageDriver, StorageDriverField, StorageProviderInstance } from './types';

/** 各厂商常用地域：value 直接作为签名 / 域名参数 */
const ALIYUN_REGIONS = [
  { value: 'cn-hangzhou', label: '华东1（杭州）' },
  { value: 'cn-shanghai', label: '华东2（上海）' },
  { value: 'cn-beijing', label: '华北2（北京）' },
  { value: 'cn-shenzhen', label: '华南1（深圳）' },
  { value: 'cn-guangzhou', label: '华南3（广州）' },
  { value: 'cn-chengdu', label: '西南1（成都）' },
  { value: 'cn-hongkong', label: '中国香港' },
  { value: 'ap-southeast-1', label: '新加坡' },
  { value: 'ap-northeast-1', label: '日本（东京）' },
  { value: 'us-west-1', label: '美国（硅谷）' },
  { value: 'eu-central-1', label: '德国（法兰克福）' },
];

const COS_REGIONS = [
  { value: 'ap-guangzhou', label: '广州' },
  { value: 'ap-shanghai', label: '上海' },
  { value: 'ap-beijing', label: '北京' },
  { value: 'ap-chengdu', label: '成都' },
  { value: 'ap-chongqing', label: '重庆' },
  { value: 'ap-nanjing', label: '南京' },
  { value: 'ap-hongkong', label: '中国香港' },
  { value: 'ap-singapore', label: '新加坡' },
  { value: 'ap-tokyo', label: '东京' },
  { value: 'ap-seoul', label: '首尔' },
  { value: 'na-siliconvalley', label: '硅谷' },
  { value: 'eu-frankfurt', label: '法兰克福' },
];

const OBS_REGIONS = [
  { value: 'cn-north-4', label: '华北-北京四' },
  { value: 'cn-north-1', label: '华北-北京一' },
  { value: 'cn-east-3', label: '华东-上海一' },
  { value: 'cn-east-2', label: '华东-上海二' },
  { value: 'cn-south-1', label: '华南-广州' },
  { value: 'cn-southwest-2', label: '西南-贵阳一' },
  { value: 'ap-southeast-1', label: '中国香港' },
  { value: 'ap-southeast-2', label: '亚太-曼谷' },
  { value: 'af-south-1', label: '非洲-约翰内斯堡' },
  { value: 'la-south-2', label: '拉美-圣地亚哥' },
];

const BUCKET_FIELD: StorageDriverField = {
  key: 'bucket',
  label: '存储桶名称',
  placeholder: 'my-bucket',
  required: true,
};

const PUBLIC_BASE_FIELD: StorageDriverField = {
  key: 'publicBaseUrl',
  label: '公开访问域名',
  placeholder: 'https://cdn.example.com',
  help: '可选 配置了 CDN 或自定义域名时填写 留空直接使用对象直链',
};

/** 必填字段校验（trim 后为空即报错） */
function requireFields(fields: StorageDriverField[], config: StorageConfig): string | null {
  for (const field of fields) {
    if (!field.required) continue;
    if (!(config[field.key] || '').trim()) return `${field.label}不能为空`;
  }
  return null;
}

export const BUILTIN_PROVIDERS: Record<string, StorageDriver> = {
  local: {
    key: 'local',
    label: '本地存储',
    description: '写入服务器磁盘 可自定义存储位置 文件类型与命名方式 支持建多条本地策略',
    fields: [
      {
        key: 'subdir',
        label: '存储位置',
        placeholder: '例如 blog',
        help: '可选 相对数据根 uploads 的子目录 留空保存时自动生成 UUID 目录 不允许与其它本地存储库重复',
      },
      {
        key: 'monthFolder',
        label: '按年月分目录',
        type: 'select',
        defaultValue: 'true',
        options: [
          { value: 'true', label: '是（202612/文件名）' },
          { value: 'false', label: '否（直接放存储位置下）' },
        ],
        help: '开启后每年每月一个子目录 便于按时间归档',
      },
      {
        key: 'allowedFileTypes',
        label: '文件类型限制',
        type: 'multiselect',
        defaultValue: 'ALL',
        options: [
          { value: 'ALL', label: '无限制' },
          { value: 'IMAGE', label: '图片' },
          { value: 'SVG', label: 'SVG' },
          { value: 'VIDEO', label: '视频' },
          { value: 'AUDIO', label: '音频' },
          { value: 'DOCUMENT', label: '文档' },
          { value: 'ARCHIVE', label: '压缩包' },
        ],
        help: '可多选 选「无限制」时忽略其它选项 上传时会按真实类型拦截',
      },
      {
        key: 'renameMethod',
        label: '重命名方式',
        type: 'select',
        defaultValue: 'RANDOM',
        options: [
          { value: 'RANDOM', label: '随机字符串' },
          { value: 'UUID', label: 'UUID' },
          { value: 'TIMESTAMP', label: '时间戳（毫秒级）' },
          { value: 'NONE', label: '无（保留原始文件名）' },
        ],
        help: '选「无」时保留上传时的原始文件名 仅清洗非法字符 重名会自动追加后缀',
      },
      {
        key: 'randomLength',
        label: '随机文件名长度',
        type: 'number',
        defaultValue: '16',
        placeholder: '8-64',
        help: '仅「随机字符串」方式生效 范围 8-64',
      },
    ],
    validate(config) {
      const raw = (config.subdir || '').trim().replace(/^\/+|\/+$/g, '');
      if (normalizeLocalSubdir(raw) !== raw) {
        return '存储位置只能包含字母 数字 下划线 短横线与斜杠';
      }
      if ((config.monthFolder || 'true') !== 'true' && config.monthFolder !== 'false') {
        return '按年月分目录取值不合法';
      }
      const types = (config.allowedFileTypes || 'ALL')
        .split(',')
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);
      const allowedTypes = ['ALL', 'IMAGE', 'SVG', 'VIDEO', 'AUDIO', 'DOCUMENT', 'ARCHIVE'];
      if (types.some((item) => !allowedTypes.includes(item))) {
        return '文件类型限制取值不合法';
      }
      if (!['RANDOM', 'UUID', 'TIMESTAMP', 'NONE'].includes((config.renameMethod || 'RANDOM').toUpperCase())) {
        return '重命名方式取值不合法';
      }
      const length = Number(config.randomLength || 16);
      if (!Number.isInteger(length) || length < 8 || length > 64) {
        return '随机文件名长度需为 8-64 的整数';
      }
      return null;
    },
    create(config) {
      return createLocalProvider('local', {
        subdir: config.subdir,
        monthFolder: config.monthFolder !== 'false',
        config,
      });
    },
  },

  s3: {
    key: 's3',
    label: 'S3 兼容存储',
    description: '通用 S3 协议对象存储 使用 S3 V4 签名直传 适配 AWS S3 / MinIO / Cloudflare R2 等',
    fields: [
      {
        key: 'endpoint',
        label: 'Endpoint',
        placeholder: 'https://s3.us-east-1.amazonaws.com',
        help: '对象存储服务的访问地址 不带协议时按 https 处理',
        required: true,
      },
      {
        key: 'region',
        label: '区域',
        placeholder: 'us-east-1',
        defaultValue: 'us-east-1',
        help: '参与签名计算 与 Endpoint 对应的区域标识',
      },
      BUCKET_FIELD,
      {
        key: 'accessKeyId',
        label: 'Access Key ID',
        placeholder: '填写 Access Key ID',
        required: true,
      },
      {
        key: 'accessKeySecret',
        label: 'Secret Access Key',
        type: 'password',
        secret: true,
        required: true,
        placeholder: '填写 Secret Access Key',
      },
      {
        key: 'style',
        label: '访问风格',
        type: 'select',
        defaultValue: 'virtual',
        options: [
          { value: 'virtual', label: '虚拟主机（bucket.endpoint）' },
          { value: 'path', label: 'Path 风格（endpoint/bucket）' },
        ],
        help: 'AWS S3 / R2 默认虚拟主机 MinIO 通常使用 Path 风格',
      },
      PUBLIC_BASE_FIELD,
    ],
    validate(config) {
      const missing = requireFields(this.fields, config);
      if (missing) return missing;
      try {
        const endpoint = config.endpoint.trim();
        new URL(/^https?:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`);
      } catch {
        return 'Endpoint 不是合法地址';
      }
      return null;
    },
    create(config) {
      return createS3Provider('s3', {
        bucket: config.bucket.trim(),
        region: config.region?.trim() || 'us-east-1',
        endpoint: config.endpoint.trim(),
        accessKeyId: config.accessKeyId.trim(),
        secretAccessKey: config.accessKeySecret,
        style: config.style === 'path' ? 'path' : 'virtual',
        publicBaseUrl: config.publicBaseUrl,
      });
    },
  },

  'aliyun-oss': {
    key: 'aliyun-oss',
    label: '阿里云 OSS',
    description: '阿里云对象存储 使用 OSS 原生 V1 签名直传 支持自定义访问域名',
    fields: [
      BUCKET_FIELD,
      {
        key: 'region',
        label: '地域',
        type: 'select',
        required: true,
        defaultValue: 'cn-hangzhou',
        options: ALIYUN_REGIONS,
      },
      {
        key: 'endpoint',
        label: '自定义 Endpoint',
        placeholder: '默认按地域生成 oss-cn-hangzhou.aliyuncs.com',
        help: '可选 使用内网 / 传输加速域名时填写 不带协议也可',
      },
      {
        key: 'accessKeyId',
        label: 'AccessKey ID',
        placeholder: 'LTAI...',
        required: true,
      },
      {
        key: 'accessKeySecret',
        label: 'AccessKey Secret',
        type: 'password',
        secret: true,
        required: true,
        placeholder: '填写 AccessKey Secret',
      },
      PUBLIC_BASE_FIELD,
    ],
    validate(config) {
      const missing = requireFields(this.fields, config);
      if (missing) return missing;
      if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket.trim())) {
        return '存储桶名称只能包含小写字母 数字与短横线';
      }
      return null;
    },
    create(config) {
      return createOssProvider('aliyun-oss', {
        bucket: config.bucket.trim(),
        endpoint: config.endpoint?.trim() || `oss-${config.region}.aliyuncs.com`,
        accessKeyId: config.accessKeyId.trim(),
        accessKeySecret: config.accessKeySecret,
        publicBaseUrl: config.publicBaseUrl,
      });
    },
  },

  'tencent-cos': {
    key: 'tencent-cos',
    label: '腾讯云 COS',
    description: '腾讯云对象存储 使用 COS 原生签名直传 存储桶需带 APPID 后缀',
    fields: [
      {
        ...BUCKET_FIELD,
        placeholder: 'examplebucket-1250000000',
        help: 'Bucket 名称必须带上 APPID 后缀',
      },
      {
        key: 'region',
        label: '地域',
        type: 'select',
        required: true,
        defaultValue: 'ap-guangzhou',
        options: COS_REGIONS,
      },
      {
        key: 'endpoint',
        label: '自定义 Endpoint',
        placeholder: '默认按地域生成 bucket.cos.ap-guangzhou.myqcloud.com',
        help: '可选 使用自定义域名 / 代理地址时填写 不带协议也可',
      },
      {
        key: 'accessKeyId',
        label: 'SecretId',
        placeholder: 'AKID...',
        required: true,
      },
      {
        key: 'accessKeySecret',
        label: 'SecretKey',
        type: 'password',
        secret: true,
        required: true,
        placeholder: '填写 SecretKey',
      },
      PUBLIC_BASE_FIELD,
    ],
    validate(config) {
      const missing = requireFields(this.fields, config);
      if (missing) return missing;
      if (!/^[a-z0-9-]+-\d+$/.test(config.bucket.trim())) {
        return 'Bucket 名称需带 APPID 后缀 例如 examplebucket-1250000000';
      }
      return null;
    },
    create(config) {
      return createCosProvider('tencent-cos', {
        bucket: config.bucket.trim(),
        region: config.region,
        endpoint: config.endpoint?.trim() || undefined,
        accessKeyId: config.accessKeyId.trim(),
        accessKeySecret: config.accessKeySecret,
        publicBaseUrl: config.publicBaseUrl,
      });
    },
  },

  'huawei-obs': {
    key: 'huawei-obs',
    label: '华为云 OBS',
    description: '华为云对象存储 使用 OBS 兼容的 S3 V4 签名直传',
    fields: [
      BUCKET_FIELD,
      {
        key: 'region',
        label: '地域',
        type: 'select',
        required: true,
        defaultValue: 'cn-north-4',
        options: OBS_REGIONS,
      },
      {
        key: 'endpoint',
        label: '自定义 Endpoint',
        placeholder: '默认按地域生成 obs.cn-north-4.myhuaweicloud.com',
        help: '可选 使用自定义域名或专线地址时填写',
      },
      {
        key: 'accessKeyId',
        label: 'Access Key ID',
        placeholder: '填写 AK',
        required: true,
      },
      {
        key: 'accessKeySecret',
        label: 'Secret Access Key',
        type: 'password',
        secret: true,
        required: true,
        placeholder: '填写 SK',
      },
      PUBLIC_BASE_FIELD,
    ],
    validate(config) {
      return requireFields(this.fields, config);
    },
    create(config) {
      return createS3Provider('huawei-obs', {
        bucket: config.bucket.trim(),
        region: config.region,
        endpoint: config.endpoint?.trim() || `obs.${config.region}.myhuaweicloud.com`,
        accessKeyId: config.accessKeyId.trim(),
        secretAccessKey: config.accessKeySecret,
        publicBaseUrl: config.publicBaseUrl,
      });
    },
  },

  'rainyun-oss': {
    key: 'rainyun-oss',
    label: '雨云对象存储',
    description: '雨云对象存储 使用 S3 V4 签名直传 兼容 S3 协议',
    fields: [
      {
        key: 'endpoint',
        label: 'Endpoint',
        placeholder: 'https://cn-s3.rainyun.com',
        help: '雨云控制台对象存储页展示的 Endpoint 地址',
        required: true,
      },
      {
        key: 'region',
        label: '区域标识',
        placeholder: 'cn',
        defaultValue: 'cn',
        help: '参与签名计算 与 Endpoint 对应的区域标识',
      },
      BUCKET_FIELD,
      {
        key: 'accessKeyId',
        label: 'Access Key',
        placeholder: '填写 Access Key',
        required: true,
      },
      {
        key: 'accessKeySecret',
        label: 'Secret Key',
        type: 'password',
        secret: true,
        required: true,
        placeholder: '填写 Secret Key',
      },
      {
        key: 'style',
        label: '访问风格',
        type: 'select',
        defaultValue: 'path',
        options: [
          { value: 'path', label: 'Path 风格（endpoint/bucket）' },
          { value: 'virtual', label: '虚拟主机（bucket.endpoint）' },
        ],
        help: '雨云默认 Path 风格 如控制台给出的是 bucket 子域名请选虚拟主机',
      },
      PUBLIC_BASE_FIELD,
    ],
    validate(config) {
      const missing = requireFields(this.fields, config);
      if (missing) return missing;
      try {
        // 只校验地址形态，真正请求时再按签名拼接
        new URL(/^https?:\/\//i.test(config.endpoint) ? config.endpoint : `https://${config.endpoint}`);
      } catch {
        return 'Endpoint 不是合法地址';
      }
      return null;
    },
    create(config) {
      return createS3Provider('rainyun-oss', {
        bucket: config.bucket.trim(),
        region: config.region?.trim() || 'cn',
        endpoint: config.endpoint.trim(),
        accessKeyId: config.accessKeyId.trim(),
        secretAccessKey: config.accessKeySecret,
        style: config.style === 'virtual' ? 'virtual' : 'path',
        publicBaseUrl: config.publicBaseUrl,
      });
    },
  },
};

/** 内置驱动的展示顺序（后台新建向导的卡片顺序） */
const DRIVER_ORDER = ['local', 's3', 'aliyun-oss', 'tencent-cos', 'huawei-obs', 'rainyun-oss'];

export function getBuiltinDriver(key: string): StorageDriver | null {
  return BUILTIN_PROVIDERS[key] ?? null;
}

export function isBuiltinProvider(key: string): boolean {
  return Boolean(BUILTIN_PROVIDERS[key]);
}

/** 驱动元数据（不含任何凭据），供后台向导渲染卡片与字段 */
export function listBuiltinDrivers(): {
  key: string;
  label: string;
  description: string;
  fields: StorageDriverField[];
}[] {
  return DRIVER_ORDER.map((key) => {
    const driver = BUILTIN_PROVIDERS[key];
    return {
      key: driver.key,
      label: driver.label,
      description: driver.description,
      fields: driver.fields,
    };
  });
}

/** 必填字段校验：provider 不是内置驱动时视为通过 */
export function validateBuiltinConfig(provider: string, config: StorageConfig): string | null {
  const driver = getBuiltinDriver(provider);
  if (!driver) return null;
  return driver.validate(config);
}

/** 接口返回给前端的配置：密钥字段一律置空，避免泄露 */
export function maskBuiltinConfig(provider: string, config: StorageConfig): StorageConfig {
  const driver = getBuiltinDriver(provider);
  if (!driver) return {};
  const masked: StorageConfig = {};
  for (const field of driver.fields) {
    const value = config[field.key] ?? '';
    masked[field.key] = field.secret ? '' : value;
  }
  return masked;
}

/**
 * 合并配置：编辑时密钥字段留空表示保留原值，
 * 其余字段按提交值覆盖（允许清空可选字段）。
 */
export function mergeBuiltinConfig(
  provider: string,
  base: StorageConfig,
  incoming: StorageConfig
): StorageConfig {
  const driver = getBuiltinDriver(provider);
  if (!driver) return {};
  const merged: StorageConfig = { ...base };
  for (const field of driver.fields) {
    if (!(field.key in incoming)) continue;
    const value = (incoming[field.key] ?? '').trim();
    if (field.secret && !value) continue;
    // 密钥不做 trim 截断之外的加工，其余字段按提交值保存
    merged[field.key] = field.secret ? incoming[field.key] : value;
  }
  return merged;
}

/** 用策略配置构造可上传实例；配置不合法时抛出可读错误 */
export function createBuiltinProvider(
  provider: string,
  config: StorageConfig
): StorageProviderInstance | null {
  const driver = getBuiltinDriver(provider);
  if (!driver) return null;
  const error = driver.validate(config);
  if (error) throw new Error(`${driver.label} 配置不完整：${error}`);
  return driver.create(config);
}
