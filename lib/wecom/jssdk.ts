// lib/wecom/jssdk.ts — 企业微信 JS-SDK（jwxwork）服务端签名
// access_token / jsapi_ticket 有效期 7200 秒，按 corpid 缓存在 globalThis 内存里（提前 5 分钟过期），
// 并发请求复用同一个 Promise，避免重复换取导致微信侧旧 ticket 失效
import { createHash, randomBytes } from 'node:crypto';

/** 缓存提前失效的余量：避免临界过期时签名刚下发就失效 */
const EXPIRE_MARGIN_MS = 5 * 60_000;

export class WecomJssdkError extends Error {
  errcode?: number;

  constructor(message: string, errcode?: number) {
    super(message);
    this.name = 'WecomJssdkError';
    this.errcode = errcode;
  }
}

interface CachedValue {
  corpId: string;
  value: string;
  expiresAt: number;
}

interface Store {
  token?: CachedValue;
  ticket?: CachedValue;
  tokenFlight?: { corpId: string; promise: Promise<string> };
  ticketFlight?: { corpId: string; promise: Promise<string> };
}

const STORE_KEY = Symbol.for('rainynest.wecom.jssdk');

type StoreGlobal = { [STORE_KEY]?: Store };
const g = globalThis as unknown as StoreGlobal;

function store(): Store {
  if (!g[STORE_KEY]) g[STORE_KEY] = {};
  return g[STORE_KEY] as Store;
}

/** 命中缓存且未过期、corpid 一致时返回缓存值 */
function readCache(entry: CachedValue | undefined, corpId: string): string | null {
  if (entry && entry.corpId === corpId && entry.expiresAt > Date.now()) return entry.value;
  return null;
}

/** 调用企业微信接口并统一处理 errcode（业务错误同样是 HTTP 200） */
async function requestWecomJson(url: string): Promise<Record<string, any>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new WecomJssdkError(`企业微信接口请求失败 HTTP ${res.status}`);
  const text = await res.text();
  let json: Record<string, any> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, any>) : null;
  } catch {
    json = null;
  }
  if (!json) throw new WecomJssdkError('企业微信接口返回内容无法解析');
  const errcode = Number(json.errcode) || 0;
  if (errcode !== 0) {
    throw new WecomJssdkError(`企业微信接口返回错误：${String(json.errmsg || '未知错误')}`, errcode);
  }
  return json;
}

export async function getAccessToken(corpId: string, secret: string): Promise<string> {
  const cache = store();
  const hit = readCache(cache.token, corpId);
  if (hit) return hit;

  const flight = cache.tokenFlight;
  if (flight && flight.corpId === corpId) return flight.promise;

  const promise = (async () => {
    const json = await requestWecomJson(
      `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(
        corpId
      )}&corpsecret=${encodeURIComponent(secret)}`
    );
    const token = typeof json.access_token === 'string' ? json.access_token : '';
    if (!token) throw new WecomJssdkError('企业微信接口未返回 access_token');
    const ttl = (Number(json.expires_in) || 7200) * 1000;
    cache.token = { corpId, value: token, expiresAt: Date.now() + Math.max(ttl - EXPIRE_MARGIN_MS, 60_000) };
    return token;
  })();

  cache.tokenFlight = { corpId, promise };
  try {
    return await promise;
  } finally {
    if (cache.tokenFlight && cache.tokenFlight.promise === promise) cache.tokenFlight = undefined;
  }
}

export async function getJsapiTicket(corpId: string, secret: string): Promise<string> {
  const cache = store();
  const hit = readCache(cache.ticket, corpId);
  if (hit) return hit;

  const flight = cache.ticketFlight;
  if (flight && flight.corpId === corpId) return flight.promise;

  const promise = (async () => {
    const token = await getAccessToken(corpId, secret);
    const json = await requestWecomJson(
      `https://qyapi.weixin.qq.com/cgi-bin/get_jsapi_ticket?access_token=${encodeURIComponent(token)}`
    );
    const ticket = typeof json.ticket === 'string' ? json.ticket : '';
    if (!ticket) throw new WecomJssdkError('企业微信接口未返回 jsapi_ticket');
    const ttl = (Number(json.expires_in) || 7200) * 1000;
    cache.ticket = { corpId, value: ticket, expiresAt: Date.now() + Math.max(ttl - EXPIRE_MARGIN_MS, 60_000) };
    return ticket;
  })();

  cache.ticketFlight = { corpId, promise };
  try {
    return await promise;
  } finally {
    if (cache.ticketFlight && cache.ticketFlight.promise === promise) cache.ticketFlight = undefined;
  }
}

/** 企业微信签名算法与公众号一致：字典序拼接（jsapi_ticket < noncestr < timestamp < url）后 sha1 */
export function signJsapiTicket(jsapiTicket: string, nonceStr: string, timestamp: number, url: string): string {
  const plain = `jsapi_ticket=${jsapiTicket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${url}`;
  return createHash('sha1').update(plain, 'utf8').digest('hex');
}

/** 生成 wx.agentConfig 需要的参数 */
export async function getWecomJsSdkConfig(
  corpId: string,
  secret: string,
  agentId: string,
  url: string
): Promise<{ corpId: string; agentId: string; timestamp: number; nonceStr: string; signature: string }> {
  const ticket = await getJsapiTicket(corpId, secret);
  const nonceStr = randomBytes(16).toString('hex');
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    corpId,
    agentId,
    timestamp,
    nonceStr,
    signature: signJsapiTicket(ticket, nonceStr, timestamp, url),
  };
}
