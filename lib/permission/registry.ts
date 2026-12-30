// lib/permission/registry.ts — 后台权限点与内置角色矩阵的统一注册表
// 新增权限点只改这里：seed 建库与运行时补注册都会自动生效

export interface CorePermission {
  name: string;
  displayName: string;
  group: string;
}

// ═══════════════ 权限清单（资源:动作，只保留代码里真正校验的权限点）═══════════════
export const CORE_PERMISSIONS: CorePermission[] = [
  // 内容：文章 / 页面 / 说说 / 留言 四类资源各有「查看」「编辑」两个范围点
  // view:all=看全部（含他人草稿 未发布 待审核） view:own=只看自己的
  // edit:all=改删全部 edit:own=只能改删自己的
  { name: 'post:create', displayName: '创建文章', group: '内容' },
  { name: 'post:publish', displayName: '发布文章（免审核）', group: '内容' },
  { name: 'post:review', displayName: '审核文章投稿', group: '内容' },
  { name: 'post:view:all', displayName: '查看文章（全部）', group: '内容' },
  { name: 'post:view:own', displayName: '查看文章（仅自己）', group: '内容' },
  { name: 'post:edit:all', displayName: '编辑文章（全部）', group: '内容' },
  { name: 'post:edit:own', displayName: '编辑文章（仅自己）', group: '内容' },
  { name: 'page:create', displayName: '创建页面', group: '内容' },
  { name: 'page:view:all', displayName: '查看页面（全部）', group: '内容' },
  { name: 'page:view:own', displayName: '查看页面（仅自己）', group: '内容' },
  { name: 'page:edit:all', displayName: '编辑页面（全部）', group: '内容' },
  { name: 'page:edit:own', displayName: '编辑页面（仅自己）', group: '内容' },
  { name: 'category:create', displayName: '创建分类', group: '内容' },
  { name: 'category:update', displayName: '更新分类', group: '内容' },
  { name: 'category:delete', displayName: '删除分类', group: '内容' },
  { name: 'tag:create', displayName: '创建标签', group: '内容' },
  { name: 'tag:update', displayName: '更新标签', group: '内容' },
  { name: 'tag:delete', displayName: '删除标签', group: '内容' },
  { name: 'moment:create', displayName: '发布说说', group: '内容' },
  { name: 'moment:view:all', displayName: '查看说说（全部）', group: '内容' },
  { name: 'moment:view:own', displayName: '查看说说（仅自己）', group: '内容' },
  { name: 'moment:edit:all', displayName: '编辑说说（全部）', group: '内容' },
  { name: 'moment:edit:own', displayName: '编辑说说（仅自己）', group: '内容' },
  { name: 'gallery:create', displayName: '创建相册', group: '内容' },
  { name: 'gallery:update', displayName: '更新相册', group: '内容' },
  { name: 'gallery:delete', displayName: '删除相册', group: '内容' },
  { name: 'link:create', displayName: '创建友链', group: '内容' },
  { name: 'link:update', displayName: '更新友链', group: '内容' },
  { name: 'link:delete', displayName: '删除友链', group: '内容' },
  { name: 'link:view', displayName: '查看订阅动态', group: '内容' },
  { name: 'link:group:manage', displayName: '管理友链分组', group: '内容' },
  { name: 'link:import', displayName: '批量导入友链', group: '内容' },
  { name: 'link:verify', displayName: '检测友链状态', group: '内容' },
  { name: 'link:application:review', displayName: '审核友链申请', group: '内容' },
  { name: 'link:self:manage', displayName: '管理自己的友链', group: '内容' },
  { name: 'comment:approve', displayName: '通过评论', group: '内容' },
  { name: 'comment:reject', displayName: '拒绝评论', group: '内容' },
  { name: 'comment:delete', displayName: '删除评论', group: '内容' },
  { name: 'guestbook:view:all', displayName: '查看留言（全部）', group: '内容' },
  { name: 'guestbook:view:own', displayName: '查看留言（仅自己）', group: '内容' },
  { name: 'guestbook:edit:all', displayName: '编辑留言（全部 含审核 置顶 回复）', group: '内容' },
  { name: 'guestbook:edit:own', displayName: '编辑留言（仅自己）', group: '内容' },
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
  { name: 'ban:manage', displayName: '封禁管理（含申诉处理）', group: '用户' },
  // 系统
  { name: 'settings:view', displayName: '访问设置界面', group: '系统' },
  { name: 'settings:update', displayName: '更改设置', group: '系统' },
  { name: 'scheduler:manage', displayName: '查看定时任务与日志', group: '系统' },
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
  { name: 'stats:view', displayName: '查看访问统计与登录记录', group: '工具' },
  { name: 'backup:manage', displayName: '备份与恢复', group: '工具' },
  // 控制台
  { name: 'console:login', displayName: '访问后台', group: '控制台' },
  // 只放行后台框架级读取：插件侧栏菜单、仪表盘插件小组件、页面编辑器的组件与接口清单，不控制任何内容增删改
  { name: 'console:access', displayName: '读取后台插件与组件', group: '控制台' },
];

// ═══════════════ 内置角色权限矩阵 ═══════════════
// 内容类资源按「查看 / 编辑 × 全部 / 自己」分工：编辑拿全部，作者与信任作者只拿自己
const SELF_CONTENT_PERMISSIONS = [
  'post:view:own', 'post:edit:own',
  'page:view:own', 'page:edit:own',
  'moment:view:own', 'moment:edit:own',
  'guestbook:view:own', 'guestbook:edit:own',
];

export const CORE_ROLE_PERMISSIONS: Record<string, string[]> = {
  editor: [
    'post:create', 'post:publish', 'post:review',
    'post:view:all', 'post:edit:all',
    'page:create', 'page:view:all', 'page:edit:all',
    'category:create', 'category:update', 'category:delete',
    'tag:create', 'tag:update', 'tag:delete',
    'moment:create', 'moment:view:all', 'moment:edit:all',
    'guestbook:view:all', 'guestbook:edit:all',
    'gallery:create', 'gallery:update', 'gallery:delete',
    'link:create', 'link:update', 'link:delete',
    'link:view',
    'link:group:manage', 'link:import', 'link:verify', 'link:application:review',
    'comment:approve', 'comment:reject', 'comment:delete',
    'photo:upload', 'photo:delete',
    'menu:create', 'menu:update', 'menu:delete',
    'emoji:manage',
    'settings:view',
    'stats:view',
    'scheduler:manage',
    'console:login', 'console:access',
  ],
  // 作者：个人中心投稿，只能看 / 改自己的内容，不进后台
  author: [
    'post:create',
    'photo:upload',
    ...SELF_CONTENT_PERMISSIONS,
  ],
  // 信任作者：免审核，可直接发布自己的文章（个人中心投稿）
  trusted_author: [
    'post:create', 'post:publish',
    'photo:upload',
    ...SELF_CONTENT_PERMISSIONS,
  ],
  viewer: [],
  // 友链管理：友链申请审核通过后自动建号时授予，只能维护自己的友链
  'link-owner': ['link:self:manage'],
};
