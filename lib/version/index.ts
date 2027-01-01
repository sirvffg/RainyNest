// lib/version/index.ts — 版本管理器：版本读取、加密封印、升级包签名校验
// 版本号唯一来源是 package.json；封印记录用 AES-256-GCM 加密后存数据库，
// 数据库被直接改写也无法伪造（密钥派生自 AUTH_SECRET / NEXTAUTH_SECRET）
import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '@/lib/prisma';

export interface VersionSnapshot {
  version: string;
  buildId: string;
  seal: { version: string; buildId: string; sealedAt: string } | null;
  sealValid: boolean;
  /** 验签公钥的指纹；分发包只有公钥，无法签发升级包 */
  publicKeyFingerprint: string | null;
}

/** 派生加密密钥：串固定前缀避免与其它用途共用 */
function cryptoKey(): Buffer {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || 'rainynest-fallback';
  return crypto.createHash('sha256').update(`rainynest:version-manager:${secret}`).digest();
}

function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cryptoKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), data.toString('base64'), cipher.getAuthTag().toString('base64')].join('.');
}

function decrypt(payload: string): string | null {
  try {
    const [ivPart, dataPart, tagPart] = payload.split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', cryptoKey(), Buffer.from(ivPart, 'base64'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    // 密钥变化或数据被改动时解密失败，按未封印处理
    return null;
  }
}

/** 读取 package.json 版本号 */
export function readCurrentVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

/** 读取构建 ID */
export function readBuildId(): string {
  try {
    return fs.readFileSync(path.join(process.cwd(), '.next/BUILD_ID'), 'utf8').trim();
  } catch {
    return '';
  }
}

/** 加密公钥包的读取口令（与 keys/build-public-bundle.mjs 保持一致） */
const PUBLIC_KEY_PASSPHRASE = 'rainynest';
/** 运行时加载的加密公钥路径 */
const PUBLIC_KEY_BUNDLE = path.join(process.cwd(), 'keys/resources/internal/cache/public-key.dat');

/** 解密公钥包（AES-256-GCM + scrypt） */
function decryptPublicBundle(raw: string): string | null {
  try {
    const bundle = JSON.parse(raw) as { salt: string; iv: string; tag: string; data: string };
    const key = crypto.scryptSync(PUBLIC_KEY_PASSPHRASE, Buffer.from(bundle.salt, 'base64'), 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(bundle.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(bundle.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(bundle.data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** 读取升级包验签公钥（只读，无法据此签发）；私钥永远不随包分发 */
export function readPublicKey(): { pem: string; fingerprint: string } | null {
  const candidates: string[] = [];
  // 1. 分发包里的加密公钥
  try {
    const decrypted = decryptPublicBundle(fs.readFileSync(PUBLIC_KEY_BUNDLE, 'utf8'));
    if (decrypted) candidates.push(decrypted);
  } catch {
    /* 未生成加密包 */
  }
  // 2. 本地开发时的明文公钥
  try {
    candidates.push(fs.readFileSync(path.join(process.cwd(), 'keys/root-public.pem'), 'utf8'));
  } catch {
    /* 未放明文公钥 */
  }
  // 3. 环境变量注入
  if (process.env.UPGRADE_PUBLIC_KEY_PEM) candidates.push(process.env.UPGRADE_PUBLIC_KEY_PEM);

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const key = crypto.createPublicKey(candidate);
      const der = key.export({ type: 'spki', format: 'der' });
      return { pem: candidate, fingerprint: crypto.createHash('sha256').update(der).digest('hex').slice(0, 32) };
    } catch {
      /* 尝试下一个来源 */
    }
  }
  return null;
}

/** 当前版本快照：版本、构建 ID、封印记录、校验结果、验签公钥指纹 */
export async function getVersionSnapshot(): Promise<VersionSnapshot> {
  const version = readCurrentVersion();
  const buildId = readBuildId();
  const row = await db.siteSetting.findUnique({
    where: { id: 'default' },
    select: { versionSeal: true },
  });

  let seal: VersionSnapshot['seal'] = null;
  if (row?.versionSeal) {
    const plain = decrypt(row.versionSeal);
    if (plain) {
      try {
        seal = JSON.parse(plain);
      } catch {
        seal = null;
      }
    }
  }

  return {
    version,
    buildId,
    seal,
    sealValid: Boolean(seal && seal.version === version && seal.buildId === buildId),
    publicKeyFingerprint: readPublicKey()?.fingerprint ?? null,
  };
}

/** 把当前版本与构建 ID 加密封印到数据库 */
export async function sealCurrentVersion() {
  const version = readCurrentVersion();
  const buildId = readBuildId();
  const record = JSON.stringify({ version, buildId, sealedAt: new Date().toISOString() });
  await db.siteSetting.upsert({
    where: { id: 'default' },
    update: { versionSeal: encrypt(record) },
    create: { id: 'default', versionSeal: encrypt(record) },
  });
  return { version, buildId };
}

/** 升级包清单签名串：version|buildId|createdAt|contentHash */
function payloadText(payload: { version: string; buildId: string; createdAt: string; contentHash: string }) {
  return [payload.version, payload.buildId, payload.createdAt, payload.contentHash].join('|');
}

/** 用内置公钥验证升级包签名（Ed25519）。分发版本没有私钥，无法生成签名 */
export function verifyManifestSignature(
  payload: { version: string; buildId: string; createdAt: string; contentHash: string },
  signature: string
): boolean {
  const pub = readPublicKey();
  if (!pub || !signature) return false;
  try {
    return crypto.verify(
      null,
      Buffer.from(payloadText(payload)),
      crypto.createPublicKey(pub.pem),
      Buffer.from(signature, 'base64')
    );
  } catch {
    return false;
  }
}

/** 版本比较：返回 1 表示 a 更新，-1 表示 a 更旧，0 相同 */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core, pre] = v.split('-');
    return { core: core.split('.').map((n) => Number(n) || 0), pre: pre ? pre.split('.') : [] };
  };
  const va = split(a);
  const vb = split(b);
  for (let i = 0; i < Math.max(va.core.length, vb.core.length); i += 1) {
    const x = va.core[i] ?? 0;
    const y = vb.core[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  // 同主版本时：正式版高于预发布版
  if (!va.pre.length && vb.pre.length) return 1;
  if (va.pre.length && !vb.pre.length) return -1;
  for (let i = 0; i < Math.max(va.pre.length, vb.pre.length); i += 1) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx > ny ? 1 : -1;
    } else if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
