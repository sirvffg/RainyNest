// lib/link/owner-role.ts — 友链归属用户的角色与权限（内置角色「友链管理」）
// 该角色只授予「管理自己的友链」权限，用于友链申请审核通过后自动建号的申请人
import { db } from '@/lib/prisma';

/** 管理自己的友链（个人中心友链管理） */
export const LINK_SELF_MANAGE = 'link:self:manage';
/** 内置角色名：友链管理 */
export const LINK_OWNER_ROLE = 'link-owner';

let ensuring: Promise<void> | null = null;

/** 确保内置权限与角色存在（幂等，进程内只执行一次） */
export function ensureLinkOwnerRole(): Promise<void> {
  if (!ensuring) {
    ensuring = (async () => {
      const permission = await db.permission.upsert({
        where: { name: LINK_SELF_MANAGE },
        update: { displayName: '管理自己的友链', group: '内容' },
        create: { name: LINK_SELF_MANAGE, displayName: '管理自己的友链', group: '内容' },
      });
      const role = await db.role.upsert({
        where: { name: LINK_OWNER_ROLE },
        update: {},
        create: {
          name: LINK_OWNER_ROLE,
          displayName: '友链管理',
          description: '可维护自己提交并通过审核的友链',
          builtIn: true,
          forbidConsole: true,
        },
      });
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
        update: {},
        create: { roleId: role.id, permissionId: permission.id },
      });
    })().catch((err) => {
      // 失败后允许下次重试
      ensuring = null;
      throw err;
    });
  }
  return ensuring;
}

/** 给用户追加「友链管理」角色（不改动其它角色）；超级管理员本身拥有全部权限，不再追加 */
export async function grantLinkOwnerRole(userId: string): Promise<void> {
  const existing = await db.userRole.findFirst({
    where: { userId, role: { name: 'administrator' } },
    select: { userId: true },
  });
  if (existing) return;

  await ensureLinkOwnerRole();
  const role = await db.role.findUnique({ where: { name: LINK_OWNER_ROLE }, select: { id: true } });
  if (!role) return;
  await db.userRole.upsert({
    where: { userId_roleId: { userId, roleId: role.id } },
    update: {},
    create: { userId, roleId: role.id },
  });
}

/**
 * 收回「友链管理」角色：仅当该用户名下已没有任何友链时执行。
 * 用于换绑好友链归属后清理原账号，还有其它友链则保留权限。
 */
export async function revokeLinkOwnerRoleIfUnused(userId: string): Promise<void> {
  const remaining = await db.link.count({ where: { ownerUserId: userId } });
  if (remaining > 0) return;
  const role = await db.role.findUnique({ where: { name: LINK_OWNER_ROLE }, select: { id: true } });
  if (!role) return;
  await db.userRole.deleteMany({ where: { userId, roleId: role.id } });
}
