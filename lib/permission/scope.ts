// lib/permission/scope.ts — 内容资源的「查看 / 编辑」范围判定
// 四类资源（文章 页面 说说 留言）统一用 {resource}:view|edit:{all|own} 判断，
// 接口只需调用这里的函数，不再各写一套归属校验。
import type { Session } from 'next-auth';
import { hasPermission } from '@/lib/api-auth';

export type ScopedResource = 'post' | 'page' | 'moment' | 'guestbook';
export type ResourceScope = 'all' | 'own' | 'none';

/** 查看范围：能看全部 / 只能看自己 / 不能看 */
export function viewScope(session: Session | null | undefined, resource: ScopedResource): ResourceScope {
  if (hasPermission(session, `${resource}:view:all`)) return 'all';
  if (hasPermission(session, `${resource}:view:own`)) return 'own';
  return 'none';
}

/** 编辑范围：能改全部 / 只能改自己 / 不能改 */
export function editScope(session: Session | null | undefined, resource: ScopedResource): ResourceScope {
  if (hasPermission(session, `${resource}:edit:all`)) return 'all';
  if (hasPermission(session, `${resource}:edit:own`)) return 'own';
  return 'none';
}

/** 能否改写 / 删除某条内容：编辑全部放行，编辑自己要求作者是本人 */
export function canEditResource(
  session: Session | null | undefined,
  resource: ScopedResource,
  authorId: string | null | undefined
): boolean {
  const scope = editScope(session, resource);
  if (scope === 'all') return true;
  if (scope === 'own') return Boolean(authorId && session?.user?.id === authorId);
  return false;
}

/** 个人中心该资源入口是否展示：有查看或编辑范围即可进入 */
export function hasResourceEntry(
  session: Session | null | undefined,
  resource: ScopedResource
): boolean {
  return viewScope(session, resource) !== 'none' || editScope(session, resource) !== 'none';
}
