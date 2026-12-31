// lib/dingtalk/jssdk.ts — 钉钉 JSAPI 服务端签名
// access_token / jsapi_ticket 有效期 7200 秒，按 AppKey 缓存在 globalThis 内存里（提前 5 分钟过期），
// 并发请求复用同一个 Promise，避免重复换取导致旧 ticket 失效
import { createHash, randomBytes } from 'node:crypto';

/** 缓存提前失效的余量：避免临界过期时签名刚下发就失效 */
const EXPIRE_MARGIN_MS = 5 * 60_000;

export class DingtalkJssdkError extends Error {
  errcode?: number;

  constructor(message: string, errcode?: number) {
    super(message);
    this.name = 'DingtalkJssdkError';
    this.errcode = errcode;
  }
}

interface CachedValue {
  appKey: string;
  value: string;
  expiresAt: number;
}

interface Store {
  token?: CachedValue;
  ticket?: CachedValue;
  tokenFlight?: { appKey: string; promise: Promise<string> };
  ticketFlight?: { appKey: string; promise: Promise<string> };
}

const STORE_KEY = Symbol.for('rainynest.dingtalk.jssdk');

type StoreGlobal = { [STORE_KEY]?: Store };
const g = globalThis as unknown as StoreGlobal;

function store(): Store {
  if (!g[STORE_KEY]) g[STORE_KEY] = {};
  return g[STORE_KEY] as Store;
}

/** 命中缓存且未过期、AppKey 一致时返回缓存值 */
function readCache(entry: CachedValue | undefined, appKey: string): string | null {
  if (entry && entry.appKey === appKey && entry.expiresAt > Date.now()) return entry.value;
  return null;
}

/** 调用钉钉接口并统一处理 errcode（业务错误同样是 HTTP 200） */
async function requestDingtalkJson(url: string): Promise<Record<string, any>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new DingtalkJssdkError(`钉钉接口请求失败 HTTP ${res.status}`);
  const text = await res.text();
  let json: Record<string, any> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, any>) : null;
  } catch {
    json = null;
  }
  if (!json) throw new DingtalkJssdkError('钉钉接口返回内容无法解析');
  const errcode = Number(json.errcode) || 0;
  if (errcode !== 0) {
    throw new DingtalkJssdkError(`钉钉接口返回错误：${String(json.errmsg || '未知错误')}`, errcode);
  }
  return json;
}

export async function getAccessToken(appKey: string, appSecret: string): Promise<string> {
  const cache = store();
  const hit = readCache(cache.token, appKey);
  if (hit) return hit;

  const flight = cache.tokenFlight;
  if (flight && flight.appKey === appKey) return flight.promise;

  const promise = (async () => {
    const json = await requestDingtalkJson(
      `https://oapi.dingtalk.com/gettoken?appkey=${encodeURIComponent(appKey)}&appsecret=${encodeURIComponent(
        appSecret
      )}`
    );
    const token = typeof json.access_token === 'string' ? json.access_token : '';
    if (!token) throw new DingtalkJssdkError('钉钉接口未返回 access_token');
    const ttl = (Number(json.expires_in) || 7200) * 1000;
    cache.token = { appKey, value: token, expiresAt: Date.now() + Math.max(ttl - EXPIRE_MARGIN_MS, 60_000) };
    return token;
  })();

  cache.tokenFlight = { appKey, promise };
  try {
    return await promise;
  } finally {
    if (cache.tokenFlight && cache.tokenFlight.promise === promise) cache.tokenFlight = undefined;
  }
}

export async function getJsapiTicket(appKey: string, appSecret: string): Promise<string> {
  const cache = store();
  const hit = readCache(cache.ticket, appKey);
  if (hit) return hit;

  const flight = cache.ticketFlight;
  if (flight && flight.appKey === appKey) return flight.promise;

  const promise = (async () => {
    const token = await getAccessToken(appKey, appSecret);
    const json = await requestDingtalkJson(
      `https://oapi.dingtalk.com/get_jsapi_ticket?access_token=${encodeURIComponent(token)}`
    );
    const ticket = typeof json.ticket === 'string' ? json.ticket : '';
    if (!ticket) throw new DingtalkJssdkError('钉钉接口未返回 jsapi_ticket');
    const ttl = (Number(json.expires_in) || 7200) * 1000;
    cache.ticket = { appKey, value: ticket, expiresAt: Date.now() + Math.max(ttl - EXPIRE_MARGIN_MS, 60_000) };
    return ticket;
  })();

  cache.ticketFlight = { appKey, promise };
  try {
    return await promise;
  } finally {
    if (cache.ticketFlight && cache.ticketFlight.promise === promise) cache.ticketFlight = undefined;
  }
}

/** 钉钉签名算法：与微信一致，字典序拼接（jsapi_ticket < noncestr < timestamp < url）后 sha1 */
export function signJsapiTicket(jsapiTicket: string, nonceStr: string, timestamp: number, url: string): string {
  const plain = `jsapi_ticket=${jsapiTicket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${url}`;
  return createHash('sha1').update(plain, 'utf8').digest('hex');
}

/** 生成 dd.config 需要的参数（corpId / agentId 透传给前端） */
export async function getDingtalkJsSdkConfig(
  appKey: string,
  appSecret: string,
  corpId: string,
  agentId: string,
  url: string
): Promise<{ corpId: string; agentId: string; timeStamp: number; nonceStr: string; signature: string }> {
  const ticket = await getJsapiTicket(appKey, appSecret);
  const nonceStr = randomBytes(16).toString('hex');
  const timeStamp = Math.floor(Date.now() / 1000);
  return {
    corpId,
    agentId,
    timeStamp,
    nonceStr,
    signature: signJsapiTicket(ticket, nonceStr, timeStamp, url),
  };
}
