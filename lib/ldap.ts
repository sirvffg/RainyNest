// lib/ldap.ts — LDAP 简单认证（bind + search）与连接测试
// ldapjs 为可选依赖：未安装时抛出明确错误，不影响构建
import { getSiteSetting } from './site';

export interface LdapProfile {
  dn: string;
  mail?: string;
  uid?: string;
  cn?: string;
  /** 目录返回的全部属性（用于完整保留登录资料） */
  attrs?: Record<string, string>;
}

/** LDAP 身份在 Identity 表中的唯一标识：优先用户名属性 其次邮箱 最后 DN */
export function getLdapIdentityKey(profile: LdapProfile): string {
  return (profile.uid || profile.mail || profile.dn || '').trim();
}

/** 转义 LDAP 过滤器中的特殊字符（RFC 4515） */
function escapeFilterValue(value: string): string {
  return value.replace(/[\\*()\0]/g, (ch) => `\\${ch.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

// 用变量拼接模块名，避免未安装可选依赖时构建阶段强制解析失败
async function loadLdapjs(): Promise<any> {
  const moduleName = 'ldapjs';
  try {
    const mod = await import(/* webpackIgnore: true */ moduleName);
    const ldap = (mod as any)?.default ?? mod;
    if (!ldap?.createClient) throw new Error('invalid module');
    return ldap;
  } catch {
    throw new Error('未安装 ldapjs，无法使用 LDAP 登录，请先安装依赖 ldapjs');
  }
}

/** 包装 ldapjs 回调为 Promise（带超时） */
function callLdap<T>(fn: (cb: (err: Error | null, value?: T) => void) => void, timeoutMs = 8000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('LDAP 服务响应超时')), timeoutMs);
    fn((err, value) => {
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value as T);
    });
  });
}

function unbindQuietly(client: any) {
  try {
    client.unbind(() => {});
  } catch {
    /* 忽略解绑异常 */
  }
}

/** 读取属性 config 归一化后的连接配置 */
function readLdapOptions(site: {
  ldapSearchScope?: string | null;
  ldapUsernameAttr?: string | null;
  ldapEmailAttr?: string | null;
  ldapDisplayNameAttr?: string | null;
}) {
  return {
    scope: site.ldapSearchScope === 'one' ? 'one' : 'sub',
    usernameAttr: (site.ldapUsernameAttr || '').trim() || 'uid',
    emailAttr: (site.ldapEmailAttr || '').trim() || 'mail',
    displayNameAttr: (site.ldapDisplayNameAttr || '').trim() || 'cn',
  };
}

/** 绑定 LDAP 服务账号（未配置 Bind DN 时匿名绑定） */
async function bindClient(
  client: any,
  bindDn?: string | null,
  bindPassword?: string | null
) {
  try {
    await callLdap<boolean>((cb) => client.bind(bindDn || '', bindPassword || '', cb));
  } catch (err) {
    const label = bindDn ? '管理员认证失败' : '匿名认证失败';
    throw new Error(`LDAP ${label}${bindDn ? ' 请检查 Bind DN 与密码' : ' 该服务可能不允许匿名访问'}`);
  }
}

/**
 * 使用 LDAP 校验用户名密码。
 * 流程：服务账号 bind → 按 ldapUserFilter（含 {username}）搜索用户 DN → 用用户 DN + 密码 bind。
 */
export async function authenticateLdap(username: string, password: string): Promise<LdapProfile> {
  const site = await getSiteSetting();
  if (!site.enableLdap) {
    throw new Error('LDAP 登录未启用');
  }
  if (!site.ldapUrl) {
    throw new Error('LDAP 服务地址未配置');
  }
  if (!site.ldapBaseDn) {
    throw new Error('LDAP Base DN 未配置');
  }
  if (!username || !password) {
    throw new Error('LDAP 用户名或密码不能为空');
  }

  const ldap = await loadLdapjs();
  const { scope, usernameAttr, emailAttr, displayNameAttr } = readLdapOptions(site);
  const filterTemplate = site.ldapUserFilter || `(${usernameAttr}={username})`;
  const filter = filterTemplate.replace(/\{username\}/g, escapeFilterValue(username));

  // ① 用服务账号（或匿名）搜索目标用户
  const searchClient = ldap.createClient({ url: site.ldapUrl, connectTimeout: 8000 });
  try {
    await bindClient(searchClient, site.ldapBindDn, site.ldapBindPassword);

    const entry = await new Promise<{ dn: string; object: Record<string, any> }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('LDAP 搜索超时')), 8000);
      let found: { dn: string; object: Record<string, any> } | null = null;
      searchClient.search(
        site.ldapBaseDn as string,
        {
          filter,
          scope,
          attributes: ['*'],
          sizeLimit: 2,
        },
        (err: Error | null, res: any) => {
          if (err) {
            clearTimeout(timer);
            reject(err);
            return;
          }
          res.on('searchEntry', (item: any) => {
            if (found) return;
            const raw = item.object ?? item.pojo ?? {};
            // ldapjs v3 的 SearchEntry 属性在 item.attributes（[{ type, values }] 数组），旧版在 object 字典
            const source = Array.isArray(item.attributes) ? item.attributes : raw.attributes;
            const attrs: Record<string, string> = {};
            if (Array.isArray(source)) {
              for (const attr of source) {
                const key = String(attr?.type || '').trim().toLowerCase();
                if (!key) continue;
                const first = Array.isArray(attr?.values) ? attr.values[0] : attr?.values;
                attrs[key] = first == null ? '' : String(first);
              }
            } else if (raw && typeof raw === 'object') {
              for (const [key, value] of Object.entries(raw)) {
                const first = Array.isArray(value) ? value[0] : value;
                attrs[key.toLowerCase()] = first == null ? '' : String(first);
              }
            }
            found = {
              dn: item.dn?.toString?.() ?? String(item.dn ?? raw.objectName ?? ''),
              object: attrs,
            };
          });
          res.on('error', (searchErr: Error) => {
            clearTimeout(timer);
            reject(searchErr);
          });
          res.on('end', () => {
            clearTimeout(timer);
            if (found) resolve(found);
            else reject(new Error('LDAP 中未找到该用户'));
          });
        },
      );
    });

    unbindQuietly(searchClient);

    // ② 用搜索到的用户 DN 校验密码
    const userClient = ldap.createClient({ url: site.ldapUrl, connectTimeout: 8000 });
    try {
      await callLdap<boolean>((cb) => userClient.bind(entry.dn, password, cb));
    } catch {
      throw new Error('LDAP 用户名或密码错误');
    } finally {
      unbindQuietly(userClient);
    }

    const pick = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = entry.object[key.toLowerCase()];
        if (typeof value === 'string' && value.trim()) return value.trim();
      }
      return undefined;
    };

    const uid = pick(usernameAttr, 'uid', 'samaccountname', 'cn');
    const mail = pick(emailAttr, 'mail');
    const cn = pick(displayNameAttr, 'cn', 'displayname');

    return { dn: entry.dn, mail, uid, cn, attrs: entry.object };
  } catch (err) {
    unbindQuietly(searchClient);
    throw err instanceof Error ? err : new Error('LDAP 认证失败');
  }
}

/**
 * 测试 LDAP 连接：服务账号 bind → 读取 Base DN 基础条目
 * 用于后台保存前校验地址、凭据与搜索路径是否可用
 */
export async function testLdapConnection(opts: {
  url: string;
  bindDn?: string | null;
  bindPassword?: string | null;
  baseDn: string;
}): Promise<{ latencyMs: number }> {
  const ldap = await loadLdapjs();
  const startedAt = Date.now();
  const client = ldap.createClient({ url: opts.url, connectTimeout: 8000 });
  try {
    await bindClient(client, opts.bindDn, opts.bindPassword);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('LDAP 搜索超时')), 8000);
      let found = false;
      client.search(
        opts.baseDn,
        { filter: '(objectClass=*)', scope: 'base', attributes: ['dn'], sizeLimit: 1 },
        (err: Error | null, res: any) => {
          if (err) {
            clearTimeout(timer);
            reject(new Error(`LDAP 基础搜索路径不可用：${err.message}`));
            return;
          }
          res.on('searchEntry', () => {
            found = true;
          });
          res.on('error', (searchErr: Error) => {
            clearTimeout(timer);
            reject(new Error(`LDAP 基础搜索路径不可用：${searchErr.message}`));
          });
          res.on('end', () => {
            clearTimeout(timer);
            if (found) resolve();
            else reject(new Error('LDAP 基础搜索路径不存在或无权限读取'));
          });
        },
      );
    });
    return { latencyMs: Date.now() - startedAt };
  } finally {
    unbindQuietly(client);
  }
}
