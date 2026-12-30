// prisma/seed.ts — 种子数据（内置角色 + ~50 权限 + 管理员 + 默认主题 + 示例内容）
// 运行：npm run db:seed
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DEMO_PAGES } from './seed-pages';
import { DEFAULT_LINK_GROUPS } from '../lib/link/default-groups';
import { CORE_PERMISSIONS, CORE_ROLE_PERMISSIONS } from '../lib/permission/registry';

const db = new PrismaClient();

// 权限清单与内置角色矩阵在 lib/permission/registry.ts 维护，这里只负责写库
const PERMISSIONS = CORE_PERMISSIONS;
const ROLE_PERMISSIONS = CORE_ROLE_PERMISSIONS;

async function main() {
  console.log('[Seed] 开始写入种子数据...');

  // 1. 权限（upsert 幂等，名称与分组以 seed 为准）
  for (const perm of PERMISSIONS) {
    await db.permission.upsert({
      where: { name: perm.name },
      update: { displayName: perm.displayName, group: perm.group },
      create: perm,
    });
  }
  console.log(`[Seed] ✓ ${PERMISSIONS.length} 个权限`);

  // 2. 内置角色
  const roles = [
    { name: 'administrator', displayName: '超级管理员', builtIn: true, forbidConsole: false, description: '拥有所有权限' },
    { name: 'editor', displayName: '编辑', builtIn: true, forbidConsole: false, description: '内容管理' },
    { name: 'author', displayName: '作者', builtIn: true, forbidConsole: false, description: '投稿需审核，只能管理自己的草稿' },
    { name: 'trusted_author', displayName: '信任作者', builtIn: true, forbidConsole: true, description: '个人中心投稿可直接发布，无需审核' },
    { name: 'viewer', displayName: '访客用户', builtIn: true, forbidConsole: true, description: '注册用户默认角色' },
    { name: 'link-owner', displayName: '友链管理', builtIn: true, forbidConsole: true, description: '可维护自己提交并通过审核的友链' },
  ];
  const roleMap = new Map<string, string>();
  const createdRoles = new Set<string>();
  for (const role of roles) {
    const existed = await db.role.findUnique({ where: { name: role.name } });
    const r = await db.role.upsert({ where: { name: role.name }, update: {}, create: role });
    roleMap.set(role.name, r.id);
    if (!existed) createdRoles.add(role.name);
  }
  console.log(`[Seed] ✓ ${roles.length} 个内置角色`);

  // 3. 角色权限绑定：仅对新建的角色写入初始矩阵
  // 已存在的内置角色权限以后台调整结果为准，重跑 seed 不覆盖
  for (const [roleName, permNames] of Object.entries(ROLE_PERMISSIONS)) {
    if (!createdRoles.has(roleName)) continue;
    const roleId = roleMap.get(roleName)!;
    const perms = await db.permission.findMany({ where: { name: { in: permNames } } });
    for (const perm of perms) {
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: perm.id } },
        update: {},
        create: { roleId, permissionId: perm.id },
      });
    }
  }
  console.log('[Seed] ✓ 角色权限绑定');

  // 3.1 后加的权限点补齐：只给内置编辑角色补发布/审核权限，不覆盖后台的其他调整
  const BOOTSTRAP_ROLE_PERMISSIONS: Record<string, string[]> = {
    editor: ['post:publish', 'post:review'],
  };
  for (const [roleName, permNames] of Object.entries(BOOTSTRAP_ROLE_PERMISSIONS)) {
    const roleId = roleMap.get(roleName);
    if (!roleId) continue;
    const perms = await db.permission.findMany({ where: { name: { in: permNames } } });
    for (const perm of perms) {
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId: perm.id } },
        update: {},
        create: { roleId, permissionId: perm.id },
      });
    }
  }

  // 3.5 清理已下线的权限点（插件角色模板仍引用的保留）
  const removed = await db.permission.deleteMany({
    where: {
      name: { notIn: PERMISSIONS.map((p) => p.name) },
      roleTemplates: { none: {} },
    },
  });
  if (removed.count > 0) console.log(`[Seed] ✓ 清理下线权限 ${removed.count} 个`);

  // 4. 管理员账号
  const adminRole = await db.role.findUnique({ where: { name: 'administrator' } });
  const admin = await db.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      displayName: '管理员',
      email: 'admin@rainynest.com',
      passwordHash: await bcrypt.hash('admin123', 10),
      bio: 'RainyNest 创始人',
    },
  });
  if (adminRole) {
    await db.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: adminRole.id } },
      update: {},
      create: { userId: admin.id, roleId: adminRole.id },
    });
  }
  console.log('[Seed] ✓ 管理员账号 admin / admin123');

  // 5. 站点设置
  await db.siteSetting.upsert({
    where: { id: 'default' },
    update: {},
    create: { id: 'default' },
  });
  console.log('[Seed] ✓ 站点设置');

  // 5.1 默认友链分组（仅在分组表为空时创建，不覆盖已有分类）
  const linkGroupCount = await db.linkGroup.count();
  if (linkGroupCount === 0) {
    await db.linkGroup.createMany({
      data: DEFAULT_LINK_GROUPS.map((name, index) => ({ name, order: index })),
    });
    console.log('[Seed] ✓ 默认友链分组');
  }

  // 6. 默认主题（激活）
  await db.theme.upsert({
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
  // 确保其他主题未激活
  await db.theme.updateMany({ where: { slug: { not: 'default' } }, data: { isActive: false } });
  console.log('[Seed] ✓ 默认主题（已激活）');

  // 7. 预装插件记录（isActive 与预装标记一致：核心插件启用，增强插件由后台手动启用）
  const plugins = [
    { slug: 'default-seo', name: 'SEO 助手', version: '1.0.0', description: '自动生成摘要 + OpenGraph/Twitter 元数据增强 + 站点验证标签', isActive: true },
    { slug: 'code-highlight', name: '代码高亮增强', version: '1.0.0', description: '高亮行区间语法转换 + Expressive Code 主题微调', isActive: true },
    { slug: 'sitemap-enhance', name: 'Sitemap 增强', version: '1.0.0', description: '完整 sitemap.xml（文章/分类/标签/相册）', isActive: false },
    { slug: 'comment-filter', name: '评论过滤', version: '1.0.0', description: '垃圾评论自动审核（关键词/IP 黑名单）', isActive: false },
  ];
  for (const p of plugins) {
    await db.plugin.upsert({ where: { slug: p.slug }, update: {}, create: p });
  }
  console.log('[Seed] ✓ 预装插件记录');

  // 8. 独立页面示例（Markdown / HTML）：已存在则跳过，不覆盖用户改过的内容
  let demoCreated = 0;
  for (const demo of DEMO_PAGES) {
    const exists = await db.page.findUnique({ where: { slug: demo.slug }, select: { id: true } });
    if (exists) continue;
    await db.page.create({ data: { ...demo, authorId: admin.id } });
    demoCreated += 1;
  }
  if (demoCreated > 0) console.log(`[Seed] ✓ 示例页面 ${demoCreated} 个（Markdown / HTML）`);

  // 9. 示例内容（仅首次为空时创建）
  const postCount = await db.post.count();
  if (postCount === 0) {
    const cat = await db.category.upsert({
      where: { slug: 'tech' },
      update: {},
      create: { name: '技术', slug: 'tech', description: '技术文章' },
    });
    const tag1 = await db.tag.upsert({ where: { slug: 'hello' }, update: {}, create: { name: '开箱', slug: 'hello' } });
    const tag2 = await db.tag.upsert({ where: { slug: 'nextjs' }, update: {}, create: { name: 'Next.js', slug: 'nextjs' } });

    await db.post.create({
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
          '1. 登录后台 `/console`（admin / admin123）',
          '2. 修改站点设置',
          '3. 写下第一篇文章',
        ].join('\n'),
        status: 'PUBLISHED',
        publishedAt: new Date(),
        words: 120,
        categoryId: cat.id,
        tags: { create: [{ tagId: tag1.id }, { tagId: tag2.id }] },
      },
    });

    await db.moment.create({
      data: {
        userId: admin.id,
        content: 'RainyNest 已成功部署 🎉 今天是个好日子。',
        status: 'PUBLISHED',
      },
    });

    const menus = [
      { name: '首页', url: '/', order: 0 },
      { name: '博客', url: '/blog', order: 1 },
      { name: '说说', url: '/moments', order: 2 },
      { name: '友链', url: '/links', order: 3 },
      { name: '相册', url: '/gallery', order: 4 },
      { name: '留言板', url: '/guestbook', order: 5 },
      { name: '归档', url: '/archive', order: 6 },
      { name: '标签', url: '/tags', order: 7 },
    ];
    for (const m of menus) {
      await db.menu.create({ data: m });
    }

    console.log('[Seed] ✓ 示例文章 / 说说 / 菜单');
  }

  console.log('[Seed] 全部完成');
}

main()
  .catch((e) => {
    console.error('[Seed] ✗ 失败:', e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
