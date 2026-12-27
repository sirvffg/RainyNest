// lib/analytics/scope.ts — 前台页面范围（客户端 Beacon 与服务端上报校验共用同一份清单）
// 在线统计与 PV 只统计前台页面：后台、个人中心、预览与登录注册类页面一律不计。
// 该文件不引入任何 Node 依赖，可被客户端组件直接引用。
export const NON_FRONTEND_PREFIXES = [
  '/console',
  '/uc',
  '/preview',
  '/signin',
  '/register',
  '/verify',
  '/forgot-password',
];

/** pathname 是否属于需要统计的前台页面 */
export function isFrontendPath(pathname: string | null | undefined): boolean {
  if (!pathname || !pathname.startsWith('/')) return false;
  return !NON_FRONTEND_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
