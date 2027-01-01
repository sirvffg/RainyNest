// middleware.ts — 保护 /console/* /uc/* 路由，并为 /uploads/* 做防盗链、私有附件签名与安全响应头
// Node.js Runtime：防盗链配置存在数据库，需要读取站点设置（Next 15.5 起中间件支持 nodejs 运行时）

import NextAuth from 'next-auth';
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { authConfig } from '@/lib/auth.config';
import { getSiteSetting } from '@/lib/site';
import { getInstallState } from '@/lib/install/state';
import { getUserUnverifiedFlags } from '@/lib/account-restriction';
import { readPrivateCache, writePrivateCache } from '@/lib/upload/private-cache';
import { getSignSecret, isPrivateUploadPath, verifySignature } from '@/lib/upload/sign';
import { validateActiveSession } from '@/lib/session-store';
import { findActiveIpBan, getRequestIp, isLoopbackIp } from '@/lib/ban';
import { matchPathRule, parsePathRedirectRules } from '@/lib/seo/redirect';
import {
  GATE_COOKIE,
  GATE_COOKIE_OPTIONS,
  issueGateToken,
} from '@/lib/ban-identity';

export const config = {
  runtime: 'nodejs',
  // 上传接口不经过中间件：Next 对经过 middleware 的请求体有 10MB 代理上限
  // （experimental.proxyClientMaxBodySize 默认值），超过后 multipart 解析失败，
  // 表现为「请求必须是 multipart/form-data」，导致 32MB 分片与 50MB 单文件上限形同虚设。
  // 站内升级包同样远超 10MB，穿过中间件会直接连接中断（浏览器只看得到 Failed to fetch）。
  // 这三个接口都在路由内部自行校验权限（photo:upload / 评论配置 / settings:update）。
  matcher: ['/((?!api/upload|api/comments/upload|api/console/system/upgrade).*)'],
};

const { auth } = NextAuth(authConfig);

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** 未完成验证账号仍可调用的接口：验证码发送/校验、退出登录与公开访问统计 */
function isUnverifiedExemptApi(pathname: string): boolean {
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) return true;
  if (pathname === '/api/profile/email' || pathname === '/api/profile/phone') return true;
  // 公开的页面访问统计：匿名可调用，避免正常浏览被限制打断
  if (pathname === '/api/analytics/pv') return true;
  return false;
}

const authMiddleware = auth(async (req) => {
  const { pathname } = req.nextUrl;
  let session = req.auth;
  const isConsole = pathname.startsWith('/console');
  const isUc = pathname.startsWith('/uc');
  const isApi = pathname.startsWith('/api');

  // 校验会话有效：退出登录 / 被下线 / 账号被禁用或锁定的旧 JWT 立即失效
  let sessionInvalid = false;
  if (session?.user?.id) {
    const valid = await validateActiveSession(session.user.sessionToken, session.user.id);
    if (!valid) {
      session = null;
      sessionInvalid = true;
    }
  }

  // ① 未登录访问后台 / 个人中心 → 登录页（保留完整路径与查询参数以便登录后返回）
  if ((isConsole || isUc) && !session?.user) {
    const signInUrl = new URL('/signin', req.url);
    signInUrl.searchParams.set('redirect', `${pathname}${req.nextUrl.search}`);
    return NextResponse.redirect(signInUrl);
  }

  // ①.5 旧 Cookie 已失效（被封禁 / 被下线 / 已过期）：写接口直接拒绝，
  // 避免被封禁账号在浏览器仍带旧 JWT 时继续以登录态写数据。
  // 登录相关与封禁申诉接口不拦，保证能重新登录、能提交申诉。
  const sessionWriteExempt = isUnverifiedExemptApi(pathname) || pathname.startsWith('/api/ban/');
  if (sessionInvalid && isApi && !READ_METHODS.has(req.method.toUpperCase()) && !sessionWriteExempt) {
    return NextResponse.json(
      { error: '登录状态已失效 请刷新页面后重新登录', code: 'SESSION_INVALID' },
      { status: 401 }
    );
  }

  // ② 未完成验证账号限制：只读拦截写操作；完全禁止拦截全部受保护接口与页面
  if (session?.user?.id && (isConsole || isUc || isApi)) {
    const site = await getSiteSetting();
    const mode = site.unverifiedRestriction;
    if (mode === 'readonly' || mode === 'blocked') {
      const isReadMethod = READ_METHODS.has(req.method.toUpperCase());
      const exemptApi = isApi && isUnverifiedExemptApi(pathname);
      const shouldCheck = mode === 'blocked' ? true : isApi && !isReadMethod;
      if (shouldCheck && !exemptApi) {
        const flags = await getUserUnverifiedFlags(session.user.id, site);
        if (flags.unverified) {
          if (isApi) {
            return NextResponse.json(
              {
                error:
                  mode === 'blocked'
                    ? '账号尚未完成验证 暂时无法访问'
                    : '账号尚未完成验证 当前为只读模式 无法执行此操作',
              },
              { status: 403 }
            );
          }
          if (isConsole || isUc) {
            return NextResponse.redirect(new URL('/verify', req.url));
          }
        }
      }
    }
  }

  // ③ 后台权限判断（个人中心只要求登录）
  if (isConsole && session?.user) {
    const roles = session.user.roles || [];
    const permissions = session.user.permissions || [];

    // 超级管理员直接放行
    if (roles.includes('administrator')) {
      return NextResponse.next();
    }

    // forbidConsole 角色（如 viewer）禁止访问后台
    if (session.user.forbidConsole === true) {
      return NextResponse.redirect(new URL('/', req.url));
    }

    // 其他角色需要 console:login 权限（登录时已缓存进 JWT）
    if (!permissions.includes('console:login')) {
      return NextResponse.redirect(new URL('/', req.url));
    }
  }

  return NextResponse.next();
});

const runAuth = authMiddleware as unknown as (
  req: NextRequest,
  event: NextFetchEvent
) => Response | undefined | Promise<Response | undefined>;

/**
 * 把域名 / URL 归一化成「可比较的键」：小写、去端口、去开头的 www.
 * 反代场景下 Host / X-Forwarded-Host / 站点配置的正式地址可能写法不同，统一后比较。
 */
function hostKey(value: string | null | undefined): string | null {
  const input = (value || '').trim();
  if (!input) return null;
  try {
    const url = new URL(input.includes('://') ? input : `https://${input}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** 豁免列表匹配：支持 example.com 与 *.example.com（端口、www 都不影响） */
function matchesAllowlist(host: string | null, allowlist: string | null): boolean {
  if (!host || !allowlist) return false;
  for (const entry of allowlist.split(/[\r\n,]+/)) {
    const raw = entry.trim();
    if (!raw) continue;
    if (raw.startsWith('*.')) {
      // 通配规则要先去掉 *. 再归一化，否则 URL 解析会因 * 非法而整条失效
      const base = hostKey(raw.slice(2));
      if (!base) continue;
      if (host === base || host.endsWith(`.${base}`)) return true;
    } else {
      const rule = hostKey(raw);
      if (rule && host === rule) return true;
    }
  }
  return false;
}

/** 判断某个设置里的资源地址是否就是当前请求的文件（用于 logo / favicon 豁免） */
function isSameUpload(value: string | null | undefined, origin: string, pathname: string): boolean {
  if (!value) return false;
  try {
    return new URL(value, origin).pathname === pathname;
  } catch {
    return false;
  }
}

/** 防盗链判定：返回 true 表示拒绝。无 Referer 的请求不会读设置（直链 / RSS 一律放行） */
async function isHotlinkBlocked(req: NextRequest, pathname: string): Promise<boolean> {
  const referer = req.headers.get('referer');
  // 无 Referer：直链、RSS 阅读器、邮件客户端等一律放行，同时省掉一次设置读取
  if (!referer) return false;

  const site = await getSiteSetting();
  // 环境变量优先：设置后强制开启，后台开关仅作展示
  const enabled =
    process.env.UPLOAD_HOTLINK_PROTECTION === '1' || site.hotlinkProtectionEnabled === true;
  if (!enabled) return false;

  // 站点 logo 与 favicon 始终豁免
  if (
    isSameUpload(site.logo, req.nextUrl.origin, pathname) ||
    isSameUpload(site.favicon, req.nextUrl.origin, pathname)
  ) {
    return false;
  }

  const refHost = hostKey(referer);
  if (!refHost) return true;

  // 同站引用放行：请求 Host / 反代 X-Forwarded-Host / 后台配置的站点地址，去掉 www 与端口后比较
  const selfHosts = new Set<string>();
  for (const candidate of [
    req.nextUrl.hostname,
    req.headers.get('host'),
    req.headers.get('x-forwarded-host'),
    site.url,
  ]) {
    const key = hostKey(candidate);
    if (key) selfHosts.add(key);
  }
  if (selfHosts.has(refHost)) return false;

  if (matchesAllowlist(refHost, site.hotlinkAllowlist)) return false;

  return true;
}

/**
 * 私有附件判定缓存：与业务代码共享（globalThis），
 * 可见性变更 / 删除附件时由 service 主动失效，避免旧状态残留。
 * 未命中时最多一次索引查询。
 */
async function needsSignature(pathname: string): Promise<boolean> {
  const cached = readPrivateCache(pathname);
  if (cached !== null) return cached;

  const isPrivate = await isPrivateUploadPath(pathname);
  writePrivateCache(pathname, isPrivate);
  return isPrivate;
}

/** 私有附件必须带有效签名，否则 403 */
async function isSignatureInvalid(req: NextRequest, pathname: string): Promise<boolean> {
  if (!(await needsSignature(pathname))) return false;
  const secret = await getSignSecret();
  return !verifySignature(
    secret,
    pathname,
    req.nextUrl.searchParams.get('exp'),
    req.nextUrl.searchParams.get('sig')
  );
}

/** 保留 www 的归一化：只小写、去端口，用于判断是否需要域名重定向 */
function rawHost(value: string | null | undefined): string | null {
  const input = (value || '').trim();
  if (!input) return null;
  try {
    return new URL(input.includes('://') ? input : `https://${input}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * 规范域名重定向：后台开启后，命中列表的旧域名 / www 变体 301 到站点 URL 的主域名。
 * 只处理页面 GET / HEAD，接口与静态资源不跳，避免前端 fetch、预取被跨域重定向打断。
 */
async function enforceCanonicalHost(req: NextRequest): Promise<Response | null> {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith('/api') || pathname.startsWith('/_next') || pathname.startsWith('/uploads/')) {
    return null;
  }
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return null;

  const site = await getSiteSetting();
  if (!site.siteRedirectEnabled) return null;

  const target = rawHost(site.url);
  const current = rawHost(req.headers.get('x-forwarded-host') || req.headers.get('host'));
  if (!target || !current || current === target) return null;
  // 列表为空表示全部非主域都跳；否则只跳命中的域名
  if (site.siteRedirectHosts.trim() && !matchesAllowlist(hostKey(current), site.siteRedirectHosts)) {
    return null;
  }

  const base = site.url.replace(/\/+$/, '');
  return NextResponse.redirect(new URL(`${pathname}${req.nextUrl.search}`, base), 301);
}

/**
 * 路径重定向：后台配置的死链规则，仅对页面 GET / HEAD 生效（与 Halo SEO 插件一致）。
 * 后台、个人中心、接口与静态资源一律不参与，避免影响登录与前端请求。
 */
async function enforcePathRedirect(req: NextRequest): Promise<Response | null> {
  const { pathname } = req.nextUrl;
  if (
    pathname.startsWith('/api') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/uploads/') ||
    pathname.startsWith('/console') ||
    pathname.startsWith('/uc')
  ) {
    return null;
  }
  const method = req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return null;
  // 只处理文档请求：Accept 明确不含 text/html（RSC 预取、图片等）时跳过
  const accept = req.headers.get('accept');
  if (accept && !accept.includes('text/html')) return null;

  const site = await getSiteSetting();
  if (!site.pathRedirectEnabled) return null;
  const rules = parsePathRedirectRules(site.pathRedirectRules);
  if (rules.length === 0) return null;

  for (const rule of rules) {
    // 后台里尚未填完的规则不参与匹配
    if (!rule.from || !rule.to) continue;
    if (!matchPathRule(rule.from, pathname)) continue;
    const target = rule.to.startsWith('/')
      ? new URL(rule.to, site.url.replace(/\/+$/, ''))
      : new URL(rule.to);
    return NextResponse.redirect(target, rule.type as 301 | 302 | 303 | 307 | 308);
  }
  return null;
}

export default async function middleware(req: NextRequest, event: NextFetchEvent) {
  const { pathname } = req.nextUrl;

  // ⓪ 上传文件安全响应头：禁止 MIME 嗅探，SVG 加沙箱 CSP，压缩包强制下载
  // 不经过 auth 包装，避免每个静态资源请求都下发会话 Cookie、影响缓存
  if (pathname.startsWith('/uploads/')) {
    if (await isSignatureInvalid(req, pathname)) {
      return new NextResponse('Forbidden', { status: 403 });
    }
    if (await isHotlinkBlocked(req, pathname)) {
      return new NextResponse('Forbidden', { status: 403 });
    }
    const res = NextResponse.next();
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    if (/\.svg$/i.test(pathname)) {
      res.headers.set(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
      );
    } else if (/\.(zip|7z|rar)$/i.test(pathname)) {
      res.headers.set('Content-Disposition', 'attachment');
    }
    return res;
  }

  // ① 安装向导：未安装时全站引导到 /install，已安装后 /install 回首页
  // 状态来自 data/.installed 与站长用户，带短 TTL 缓存，不随进程重启失效
  if (!pathname.startsWith('/_next') && !pathname.startsWith('/uploads/')) {
    const isInstallPath = pathname === '/install' || pathname.startsWith('/install/');
    const isInstallApi = pathname === '/api/install' || pathname.startsWith('/api/install/');
    const isStaticAsset = pathname === '/favicon.webp' || pathname === '/logo.webp' || pathname === '/robots.txt';
    if (!isInstallPath && !isInstallApi && !isStaticAsset) {
      const installState = await getInstallState();
      if (!installState.installed) {
        if (pathname.startsWith('/api')) {
          return NextResponse.json({ error: '站点尚未完成安装', code: 'NOT_INSTALLED' }, { status: 409 });
        }
        return NextResponse.redirect(new URL('/install', req.url));
      }
    } else if (isInstallPath) {
      const installState = await getInstallState();
      if (installState.installed) {
        return NextResponse.redirect(new URL('/', req.url));
      }
    }
  }

  // ① IP 封禁：整站拦截，只放行申诉页与申诉接口
  const ipBanResponse = await enforceIpBan(req);
  if (ipBanResponse) return ipBanResponse;

  // ①.5 规范域名重定向：旧域名 / www 变体 301 到站点 URL
  const hostRedirect = await enforceCanonicalHost(req);
  if (hostRedirect) return hostRedirect;

  // ①.6 路径重定向：死链规则跳转
  const pathRedirect = await enforcePathRedirect(req);
  if (pathRedirect) return pathRedirect;

  // ② 封禁页通行凭证：只有真正进入申诉页才签发，申诉页登录接口凭它放行
  if (pathname === '/banned') {
    const authRes = await runAuth(req, event);
    const res = authRes instanceof NextResponse ? authRes : NextResponse.next();
    res.cookies.set(GATE_COOKIE, issueGateToken(), GATE_COOKIE_OPTIONS);
    return res;
  }

  return runAuth(req, event);
}

/** 被封禁 IP 仍可访问的路径：申诉页与申诉接口，否则被封后无法提交申诉 */
function isIpBanExempt(pathname: string): boolean {
  return pathname === '/banned' || pathname.startsWith('/api/ban/');
}

/**
 * IP 封禁拦截：页面请求跳申诉页，接口请求返回 403。
 * 只拦文档请求与接口，静态资源（JS / 图片等）直接放行，避免封禁页面自身加载失败。
 */
async function enforceIpBan(req: NextRequest): Promise<Response | null> {
  const { pathname } = req.nextUrl;
  if (isIpBanExempt(pathname)) return null;
  if (pathname.startsWith('/_next') || pathname.startsWith('/uploads/')) return null;

  // 页面文档、RSC 客户端跳转 / 预取、接口请求都要拦：
  // 只判断 Accept: text/html 会放过 Next 的 text/x-component 请求，导致被封 IP 仍能站内跳转浏览
  const isApi = pathname.startsWith('/api');

  const ip = await getRequestIp(req);
  if (!ip || isLoopbackIp(ip)) return null;
  const ban = await findActiveIpBan(ip);
  if (!ban) return null;

  if (isApi) {
    return NextResponse.json(
      { error: ban.reason ? `当前 IP 已被封禁：${ban.reason}` : '当前 IP 已被封禁', code: 'IP_BANNED', appealUrl: '/banned' },
      { status: 403 }
    );
  }
  return NextResponse.redirect(new URL('/banned', req.url));
}
