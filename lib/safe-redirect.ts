// lib/safe-redirect.ts — 登录 / 注册回跳地址校验（仅允许站内相对路径 避免开放重定向与登录页循环）
export function safeRedirectPath(value: string | null | undefined, fallback = '/'): string {
  const path = (value || '').trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return fallback;
  // 不允许跳回登录 / 注册页 避免循环
  if (/^\/(signin|register)(\/|\?|#|$)/.test(path)) return fallback;
  return path;
}
