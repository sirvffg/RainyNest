// lib/permission/bootstrap.ts — 历史安装的权限点补注册
// 新装的库由 seed 写入；老库只在打开角色管理时补齐「代码已校验但库里缺注册」的权限点。
// 补注册的权限按内置角色矩阵授予对应内置角色；已有权限的后台调整结果不受影响。
import { db } from '@/lib/prisma';
import { CORE_PERMISSIONS, CORE_ROLE_PERMISSIONS } from './registry';

let ensuring: Promise<void> | null = null;

/** 权限拆分迁移：新权限点由旧的合并权限平替，按原权限持有者补齐，避免角色能力被静默收回 */
const SPLIT_MIGRATIONS: { from: string; to: string }[] = [
  // 留言早期借用评论权限
  { from: 'comment:approve', to: 'guestbook:edit:all' },
  { from: 'comment:delete', to: 'guestbook:edit:all' },
  // 统计页、定时任务以前只要有后台访问权就能看
  { from: 'console:login', to: 'stats:view' },
  { from: 'console:login', to: 'scheduler:manage' },
  // 封禁管理以前借用用户编辑权限
  { from: 'user:update', to: 'ban:manage' },
  // 内容四类资源拆成「查看 / 编辑 × 全部 / 自己」：旧的更新与查看收缩为自己，删除等价于编辑全部
  { from: 'post:update', to: 'post:edit:own' },
  { from: 'post:delete', to: 'post:edit:all' },
  { from: 'page:get', to: 'page:view:own' },
  { from: 'page:update', to: 'page:edit:own' },
  { from: 'page:delete', to: 'page:edit:all' },
  { from: 'moment:update', to: 'moment:edit:own' },
  { from: 'moment:delete', to: 'moment:edit:all' },
  { from: 'guestbook:review', to: 'guestbook:edit:all' },
  { from: 'guestbook:delete', to: 'guestbook:edit:all' },
];

/** 已下线权限点：迁移完成后从库里清掉，避免角色页出现永远不生效的旧权限 */
const REMOVED_PERMISSIONS = [
  'post:update', 'post:delete',
  'page:get', 'page:update', 'page:delete',
  'moment:update', 'moment:delete',
  'guestbook:review', 'guestbook:delete',
];

/** 内置角色收回的权限：作者 / 信任作者不进后台，后台侧权限一律不保留 */
const ROLE_PERMISSION_REVOKE: Record<string, string[]> = {
  author: ['console:login', 'console:access', 'stats:view', 'scheduler:manage'],
  trusted_author: ['console:login', 'console:access', 'stats:view', 'scheduler:manage'],
};

/** 范围归一化：同一资源的「全部」与「自己」同时持有时，只保留「全部」 */
const SCOPE_NORMALIZE: [string, string][] = [
  ['post', 'view'], ['post', 'edit'],
  ['page', 'view'], ['page', 'edit'],
  ['moment', 'view'], ['moment', 'edit'],
  ['guestbook', 'view'], ['guestbook', 'edit'],
];

/** 给指定角色补授权限（幂等） */
async function grantRolePermissions(roleId: string, permissionIds: string[]): Promise<void> {
  for (const permissionId of permissionIds) {
    await db.rolePermission.upsert({
      where: { roleId_permissionId: { roleId, permissionId } },
      update: {},
      create: { roleId, permissionId },
    });
  }
}

/** 幂等，进程内只执行一次 */
export function ensureCorePermissions(): Promise<void> {
  if (!ensuring) {
    ensuring = (async () => {
      const existingRows = await db.permission.findMany({
        select: { id: true, name: true, displayName: true, group: true },
      });
      const existing = new Map(existingRows.map((p) => [p.name, p]));

      // 显示名与分组以代码注册表为准：改了文案后老库不会继续显示旧名字
      for (const perm of CORE_PERMISSIONS) {
        const current = existing.get(perm.name);
        if (!current) continue;
        if (current.displayName === perm.displayName && current.group === perm.group) continue;
        await db.permission.update({
          where: { id: current.id },
          data: { displayName: perm.displayName, group: perm.group },
        });
      }

      const missing = CORE_PERMISSIONS.filter((perm) => !existing.has(perm.name));
      if (missing.length > 0) {
        await db.permission.createMany({ data: missing });
        const created = new Set(missing.map((perm) => perm.name));

        // 1. 内置角色按矩阵补上本次新建的权限点
        for (const [roleName, names] of Object.entries(CORE_ROLE_PERMISSIONS)) {
          const granted = names.filter((name) => created.has(name));
          if (granted.length === 0) continue;
          const role = await db.role.findUnique({ where: { name: roleName }, select: { id: true } });
          if (!role) continue;
          const perms = await db.permission.findMany({
            where: { name: { in: granted } },
            select: { id: true },
          });
          await grantRolePermissions(role.id, perms.map((p) => p.id));
        }

        // 2. 权限拆分的存量迁移：持有旧权限的自定义角色同样拿到新权限点
        for (const { from, to } of SPLIT_MIGRATIONS) {
          if (!created.has(to)) continue;
          const [source, target] = await Promise.all([
            db.permission.findUnique({ where: { name: from }, select: { id: true } }),
            db.permission.findUnique({ where: { name: to }, select: { id: true } }),
          ]);
          if (!source || !target) continue;
          const holders = await db.rolePermission.findMany({
            where: { permissionId: source.id },
            select: { roleId: true },
          });
          for (const holder of holders) {
            await grantRolePermissions(holder.roleId, [target.id]);
          }
        }
      }

      // 3. 内置角色收敛：作者 / 信任作者不保留任何后台侧权限（幂等，每次打开角色管理都校正一次）
      for (const [roleName, names] of Object.entries(ROLE_PERMISSION_REVOKE)) {
        const role = await db.role.findUnique({ where: { name: roleName }, select: { id: true } });
        if (!role) continue;
        await db.rolePermission.deleteMany({
          where: { roleId: role.id, permission: { name: { in: names } } },
        });
      }

      // 4. 清理已下线权限点：仍被插件角色模板引用的保留，避免模板套用后缺权限
      await db.permission.deleteMany({
        where: { name: { in: REMOVED_PERMISSIONS }, roleTemplates: { none: {} } },
      });

      // 5. 「全部」已覆盖「自己」：同一角色同时持有时去掉多余的自已范围，角色页不会出现重复勾选
      for (const [resource, action] of SCOPE_NORMALIZE) {
        const [all, own] = await Promise.all([
          db.permission.findUnique({ where: { name: `${resource}:${action}:all` }, select: { id: true } }),
          db.permission.findUnique({ where: { name: `${resource}:${action}:own` }, select: { id: true } }),
        ]);
        if (!all || !own) continue;
        const holders = await db.rolePermission.findMany({
          where: { permissionId: all.id },
          select: { roleId: true },
        });
        if (holders.length === 0) continue;
        await db.rolePermission.deleteMany({
          where: { permissionId: own.id, roleId: { in: holders.map((h) => h.roleId) } },
        });
      }
    })().catch((err) => {
      // 失败后允许下次重试
      ensuring = null;
      throw err;
    });
  }
  return ensuring;
}
