// prisma/seed.ts — 种子数据（内置角色 + ~50 权限 + 管理员 + 默认主题 + 示例内容）
// 运行：npm run db:seed
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DEMO_PAGES } from './seed-pages';
import { DEFAULT_LINK_GROUPS } from '../lib/link/default-groups';

const db = new PrismaClient();

// ═══════════════ 权限清单（资源:动作，只保留代码里真正校验的权限点）═══════════════
const PERMISSIONS: { name: string; displayName: string; group: string }[] = [
  // 内容
  { name: 'post:create', displayName: '创建文章', group: '内容' },
  { name: 'post:update', displayName: '更新文章', group: '内容' },
  { name: 'post:delete', displayName: '删除文章', group: '内容' },
  { name: 'post:publish', displayName: '发布文章（免审核）', group: '内容' },
  { name: 'post:review', displayName: '审核文章投稿', group: '内容' },
  { name: 'page:get', displayName: '查看页面（含草稿预览）', group: '内容' },
  { name: 'page:create', displayName: '创建页面', group: '内容' },
  { name: 'page:update', displayName: '更新页面', group: '内容' },
  { name: 'page:delete', displayName: '删除页面', group: '内容' },
  { name: 'category:create', displayName: '创建分类', group: '内容' },
  { name: 'category:update', displayName: '更新分类', group: '内容' },
  { name: 'category:delete', displayName: '删除分类', group: '内容' },
  { name: 'tag:create', displayName: '创建标签', group: '内容' },
  { name: 'tag:update', displayName: '更新标签', group: '内容' },
  { name: 'tag:delete', displayName: '删除标签', group: '内容' },
  { name: 'moment:create', displayName: '发布说说', group: '内容' },
  { name: 'moment:update', displayName: '更新说说', group: '内容' },
  { name: 'moment:delete', displayName: '删除说说', group: '内容' },
  { name: 'gallery:create', displayName: '创建相册', group: '内容' },
  { name: 'gallery:update', displayName: '更新相册', group: '内容' },
  { name: 'gallery:delete', displayName: '删除相册', group: '内容' },
  { name: 'link:create', displayName: '创建友链', group: '内容' },
  { name: 'link:update', displayName: '更新友链', group: '内容' },
  { name: 'link:delete', displayName: '删除友链', group: '内容' },
  { name: 'link:group:manage', displayName: '管理友链分组', group: '内容' },
  { name: 'link:import', displayName: '批量导入友链', group: '内容' },
  { name: 'link:verify', displayName: '检测友链状态', group: '内容' },
  { name: 'link:application:review', displayName: '审核友链申请', group: '内容' },
  { name: 'link:self:manage', displayName: '管理自己的友链', group: '内容' },
  { name: 'comment:approve', displayName: '通过评论', group: '内容' },
  { name: 'comment:reject', displayName: '拒绝评论', group: '内容' },
  { name: 'comment:delete', displayName: '删除评论', group: '内容' },
  { name: 'photo:upload', displayName: '上传图片', group: '内容' },
  { name: 'photo:delete', displayName: '删除图片', group: '内容' },
  { name: 'menu:create', displayName: '创建菜单', group: '内容' },
  { name: 'menu:update', displayName: '更新菜单', group: '内容' },
  { name: 'menu:delete', displayName: '删除菜单', group: '内容' },
  { name: 'emoji:manage', displayName: '管理表情库', group: '内容' },
  // 用户系统
  { name: 'user:list', displayName: '用户列表', group: '用户' },
  { name: 'user:create', displayName: '创建用户', group: '用户' },
  { name: 'user:update', displayName: '更新用户', group: '用户' },
  { name: 'user:delete', displayName: '删除用户', group: '用户' },
  { name: 'user:reset-password', displayName: '重置密码', group: '用户' },
  { name: 'user:assign-role', displayName: '分配角色', group: '用户' },
  { name: 'role:list', displayName: '角色列表', group: '用户' },
  { name: 'role:create', displayName: '创建角色', group: '用户' },
  { name: 'role:update', displayName: '更新角色', group: '用户' },
  { name: 'role:delete', displayName: '删除角色', group: '用户' },
  // 系统
  { name: 'settings:view', displayName: '访问设置界面', group: '系统' },
  { name: 'settings:update', displayName: '更改设置', group: '系统' },
  // 扩展
  { name: 'plugin:install', displayName: '安装插件', group: '扩展' },
  { name: 'plugin:uninstall', displayName: '卸载插件', group: '扩展' },
  { name: 'plugin:activate', displayName: '启用插件', group: '扩展' },
  { name: 'plugin:deactivate', displayName: '禁用插件', group: '扩展' },
  { name: 'plugin:config', displayName: '插件配置', group: '扩展' },
  { name: 'theme:install', displayName: '安装主题', group: '扩展' },
  { name: 'theme:uninstall', displayName: '卸载主题', group: '扩展' },
  { name: 'theme:config', displayName: '主题配置', group: '扩展' },
  { name: 'theme:activate', displayName: '激活主题', group: '扩展' },
  // 工具
  { name: 'tool:maintenance', displayName: '维护操作（清缓存 重建索引）', group: '工具' },
  // 控制台
  { name: 'console:login', displayName: '访问后台', group: '控制台' },
  { name: 'console:access', displayName: '调用后台接口', group: '控制台' },
];

// ═══════════════ 内置角色权限矩阵 ═══════════════
const ROLE_PERMISSIONS: Record<string, string[]> = {
  editor: [
    'post:create', 'post:update', 'post:delete',
    'post:publish', 'post:review',
    'page:get', 'page:create', 'page:update', 'page:delete',
    'category:create', 'category:update', 'category:delete',
    'tag:create', 'tag:update', 'tag:delete',
    'moment:create', 'moment:update', 'moment:delete',
    'gallery:create', 'gallery:update', 'gallery:delete',
    'link:create', 'link:update', 'link:delete',
    'link:group:manage', 'link:import', 'link:verify', 'link:application:review',
    'comment:approve', 'comment:reject', 'comment:delete',
    'photo:upload', 'photo:delete',
    'menu:create', 'menu:update', 'menu:delete',
    'emoji:manage',
    'settings:view',
    'console:login', 'console:access',
  ],
  author: [
    'post:create', 'post:update',
    'photo:upload',
    'console:login', 'console:access',
  ],
  // 信任作者：免审核，可直接发布自己的文章（个人中心投稿）
  trusted_author: [
    'post:create', 'post:update', 'post:publish',
    'photo:upload',
  ],
  viewer: [],
  // 友链管理：友链申请审核通过后自动建号时授予，只能维护自己的友链
  'link-owner': ['link:self:manage'],
};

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
    { slug: 'rss-feed', name: 'RSS 订阅', version: '1.0.0', description: 'RSS/Atom 双格式输出', isActive: true },
    { slug: 'reading-time', name: '阅读时间', version: '1.0.0', description: '文章阅读时间显示', isActive: true },
    { slug: 'sitemap-enhance', name: 'Sitemap 增强', version: '1.0.0', description: '完整 sitemap.xml（文章/分类/标签/相册）', isActive: false },
    { slug: 'comment-filter', name: '评论过滤', version: '1.0.0', description: '垃圾评论自动审核（关键词/IP 黑名单）', isActive: false },
    { slug: 'related-posts', name: '相关文章', version: '1.0.0', description: '按共享标签推荐相关文章', isActive: false },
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
      { name: '归档', url: '/archive', order: 5 },
      { name: '标签', url: '/tags', order: 6 },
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
