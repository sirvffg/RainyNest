// lib/install/seed.ts — 基础数据写入（安装向导与命令行 seed 共用）
// 权限矩阵、内置角色、默认主题、菜单、示例内容都在这里，调用方只负责准备管理员密码哈希
import type { Prisma } from '@prisma/client';
import { DEMO_PAGES } from '../../prisma/seed-pages';
import { DEFAULT_LINK_GROUPS } from '@/lib/link/default-groups';
import { CORE_PERMISSIONS, CORE_ROLE_PERMISSIONS } from '@/lib/permission/registry';

/** 事务客户端：PrismaClient 同样满足这个类型，命令行 seed 可直接传 db */
type SeedClient = Prisma.TransactionClient;

/** 内置角色：与后台「用户 → 角色」里看到的一致 */
const BUILTIN_ROLES = [
  { name: 'administrator', displayName: '超级管理员', builtIn: true, forbidConsole: false, description: '拥有所有权限' },
  { name: 'editor', displayName: '编辑', builtIn: true, forbidConsole: false, description: '内容管理' },
  { name: 'author', displayName: '作者', builtIn: true, forbidConsole: false, description: '投稿需审核，只能管理自己的草稿' },
  { name: 'trusted_author', displayName: '信任作者', builtIn: true, forbidConsole: true, description: '个人中心投稿可直接发布，无需审核' },
  { name: 'viewer', displayName: '访客用户', builtIn: true, forbidConsole: true, description: '注册用户默认角色' },
  { name: 'link-owner', displayName: '友链管理', builtIn: true, forbidConsole: true, description: '可维护自己提交并通过审核的友链' },
];

/** 后加的权限点：只给内置编辑角色补发布/审核，不覆盖后台的其他调整 */
const BOOTSTRAP_ROLE_PERMISSIONS: Record<string, string[]> = {
  editor: ['post:publish', 'post:review'],
};

const DEFAULT_MENUS = [
  { name: '首页', url: '/', order: 0 },
  { name: '博客', url: '/blog', order: 1 },
  { name: '说说', url: '/moments', order: 2 },
  { name: '友链', url: '/links', order: 3 },
  { name: '相册', url: '/gallery', order: 4 },
  { name: '留言板', url: '/guestbook', order: 5 },
  { name: '归档', url: '/archive', order: 6 },
  { name: '标签', url: '/tags', order: 7 },
];

export interface SeedAdmin {
  username: string;
  email: string;
  displayName: string;
  /** 调用方预先算好的 bcrypt 哈希 */
  passwordHash: string;
  bio?: string | null;
  /** 站长标识：安装向导创建的管理员为 true */
  siteOwner?: boolean;
}

export interface SeedOptions {
  admin: SeedAdmin;
  /** 是否写入示例文章、说说与默认菜单 */
  withDemo: boolean;
  /** 站点基本信息：只在新建站点设置行时写入，已有站点不会被覆盖 */
  site?: { title?: string; url?: string; description?: string };
}

export interface SeedResult {
  adminId: string;
  permissionCount: number;
  roleCount: number;
}

/** 写入基础数据；幂等，重复执行只补缺不覆盖后台调整过的内容 */
export async function seedBaseData(client: SeedClient, options: SeedOptions): Promise<SeedResult> {
  // 1. 权限（upsert 幂等，名称与分组以代码为准）
  for (const perm of CORE_PERMISSIONS) {
    await client.permission.upsert({
      where: { name: perm.name },
      update: { displayName: perm.displayName, group: perm.group },
      create: perm,
    });
  }

  // 2. 内置角色
  const roleMap = new Map<string, string>();
  const createdRoles = new Set<string>();
  for (const role of BUILTIN_ROLES) {
    const existed = await client.role.findUnique({ where: { name: role.name } });
    const row = await client.role.upsert({ where: { name: role.name }, update: {}, create: role });
    roleMap.set(role.name, row.id);
    if (!existed) createdRoles.add(role.name);
  }

  // 3. 角色权限绑定：仅对新建的角色写入初始矩阵，已有角色以后台调整结果为准
  for (const [roleName, permNames] of Object.entries(CORE_ROLE_PERMISSIONS)) {
    if (!createdRoles.has(roleName)) continue;
    const roleId = roleMap.get(roleName);
    if (!roleId) continue;
    const perms = await client.permission.findMany({ where: { name: { in: permNames } } });
    for (const perm of perms) {
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: perm.id } },
        update: {},
        create: { roleId, permissionId: perm.id },
      });
    }
  }

  // 3.1 后加的权限点补齐
  for (const [roleName, permNames] of Object.entries(BOOTSTRAP_ROLE_PERMISSIONS)) {
    const roleId = roleMap.get(roleName);
    if (!roleId) continue;
    const perms = await client.permission.findMany({ where: { name: { in: permNames } } });
    for (const perm of perms) {
      await client.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: perm.id } },
        update: {},
        create: { roleId, permissionId: perm.id },
      });
    }
  }

  // 3.5 清理已下线的权限点（插件角色模板仍引用的保留）
  await client.permission.deleteMany({
    where: {
      name: { notIn: CORE_PERMISSIONS.map((p) => p.name) },
      roleTemplates: { none: {} },
    },
  });

  // 4. 管理员账号 + 角色绑定
  const admin = await client.user.upsert({
    where: { username: options.admin.username },
    update: {},
    create: {
      username: options.admin.username,
      displayName: options.admin.displayName,
      email: options.admin.email,
      passwordHash: options.admin.passwordHash,
      bio: options.admin.bio ?? null,
      siteOwner: options.admin.siteOwner === true,
    },
  });
  const adminRoleId = roleMap.get('administrator');
  if (adminRoleId) {
    await client.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: adminRoleId } },
      update: {},
      create: { userId: admin.id, roleId: adminRoleId },
    });
  }

  // 5. 站点设置：仅在缺失时创建，安装向导填写的站点信息带进去
  await client.siteSetting.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      ...(options.site?.title ? { title: options.site.title } : {}),
      ...(options.site?.url ? { url: options.site.url } : {}),
      ...(options.site?.description ? { description: options.site.description } : {}),
    },
  });

  // 5.1 默认友链分组（仅在分组表为空时创建，不覆盖已有分类）
  const linkGroupCount = await client.linkGroup.count();
  if (linkGroupCount === 0) {
    await client.linkGroup.createMany({
      data: DEFAULT_LINK_GROUPS.map((name, index) => ({ name, order: index })),
    });
  }

  // 6. 默认主题（激活）
  await client.theme.upsert({
    where: { slug: 'default' },
    update: { isActive: true },
    create: {
      slug: 'default',
      name: '默认主题',
      version: '1.0.0',
      description: 'RainyNest 预装的默认主题，白底蓝调极简风',
      author: 'RainyNest Team',
      isActive: true,
    },
  });
  await client.theme.updateMany({ where: { slug: { not: 'default' } }, data: { isActive: false } });

  // 7. 预装插件记录（增强插件由后台手动启用）
  await client.plugin.upsert({
    where: { slug: 'comment-filter' },
    update: {},
    create: {
      slug: 'comment-filter',
      name: '评论过滤',
      version: '1.0.0',
      description: '垃圾评论自动审核（关键词/IP 黑名单）',
      isActive: false,
    },
  });

  if (options.withDemo) {
    // 8. 独立页面示例：已存在则跳过，不覆盖用户改过的内容
    for (const demo of DEMO_PAGES) {
      const exists = await client.page.findUnique({ where: { slug: demo.slug }, select: { id: true } });
      if (exists) continue;
      await client.page.create({ data: { ...demo, authorId: admin.id } });
    }

    // 9. 示例内容（仅在没有任何文章时创建）
    const postCount = await client.post.count();
    if (postCount === 0) {
      const cat = await client.category.upsert({
        where: { slug: 'tech' },
        update: {},
        create: { name: '技术', slug: 'tech', description: '技术文章' },
      });
      const tag1 = await client.tag.upsert({ where: { slug: 'hello' }, update: {}, create: { name: '开箱', slug: 'hello' } });
      const tag2 = await client.tag.upsert({ where: { slug: 'nextjs' }, update: {}, create: { name: 'Next.js', slug: 'nextjs' } });

      await client.post.create({
        data: {
          authorId: admin.id,
          title: 'RainyNest 安装成功',
          slug: 'rainynest-hello-world',
          summary: '恭喜你成功部署 RainyNest 博客系统，这篇示例文章展示了 Markdown 渲染能力。',
          content: [
            '# RainyNest 安装成功',
            '',
            '恭喜你成功部署 **RainyNest** 博客系统。',
            '',
            '## Markdown 能力',
            '',
            '- GFM 表格 / 删除线 / 任务列表',
            '- 代码高亮（Expressive Code）',
            '- 数学公式：$E = mc^2$',
            '',
            '```typescript',
            'const nest = { name: "RainyNest", plugins: true, themes: true };',
            'console.log(`Hello, ${nest.name}!`);',
            '```',
            '',
            '## 下一步',
            '',
            '1. 用你设置的管理员账号登录 `/console`',
            '2. 在「设置 → 站点」里补全站点信息',
            '3. 写下第一篇文章',
          ].join('\n'),
          status: 'PUBLISHED',
          publishedAt: new Date(),
          words: 120,
          categoryId: cat.id,
          tags: { create: [{ tagId: tag1.id }, { tagId: tag2.id }] },
        },
      });

      await client.moment.create({
        data: {
          userId: admin.id,
          content: 'RainyNest 已成功部署，今天是个好日子。',
          status: 'PUBLISHED',
        },
      });

      for (const menu of DEFAULT_MENUS) {
        await client.menu.create({ data: menu });
      }
    }
  } else {
    // 不导入示例文章时也要有可用菜单，否则前台导航是空的
    const menuCount = await client.menu.count();
    if (menuCount === 0) {
      for (const menu of DEFAULT_MENUS) {
        await client.menu.create({ data: menu });
      }
    }
  }

  return { adminId: admin.id, permissionCount: CORE_PERMISSIONS.length, roleCount: BUILTIN_ROLES.length };
}
