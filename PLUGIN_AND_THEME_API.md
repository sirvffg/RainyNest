# RainyNest 插件 & 主题 API 手册

> 本文档基于 `@rainynest/plugin-types` v1.0.0 和 `lib/theme.ts` 实际实现生成

---

## 第一部分：插件 API

### 1. 插件目录结构

```
scripts/plugins/<slug>/
├── plugin.json              # 元数据（必填）
├── index.js                 # 入口（ES module，default 导出一个工厂函数）
├── config.json              # 默认配置（可选，首次安装时复制到 data/plugins-json/）
├── templates/               # 插件自带的默认模板（可选）
│   └── <name>.tsx
└── ...                      # 其他资源文件
```

### 2. plugin.json 字段

```jsonc
{
  "slug": "my-plugin",              // 必填，唯一标识
  "name": "我的插件",                // 必填，展示名
  "version": "1.0.0",               // 必填，语义化版本
  "description": "功能说明",          // 可选
  "author": "作者",                  // 可选
  "entry": "index.ts",              // 可选，入口文件，默认 index.ts
  "permissions": [                   // 可选，向 RBAC 注册新权限
    { "name": "plugin.myplugin.manage", "displayName": "管理我的插件", "group": "我的插件" }
  ],
  "roleTemplates": [                // 可选，提供预设角色
    { "name": "myplugin-admin", "displayName": "我的插件管理员", "permissions": ["plugin.myplugin.manage"] }
  ],
  "database": {                      // 可选，声明需要独立 SQLite
    "enabled": true,
    "migrations": [
      { "version": "1.0.0", "description": "初始化表", "file": "migrations/1.0.0.sql" }
    ]
  },
  "configSchema": {}                 // 可选，后台配置表单 schema
}
```

### 3. 插件入口

```ts
export default function myPlugin(ctx: PluginContext): ExtensionHandlers {
  // 启动逻辑写在这里
  ctx.logger.info('插件加载成功');

  return {
    // 扩展点实现（可选，见下）
  };
}
```

---

### 4. PluginContext — 宿主注入的上下文对象

插件加载时由引擎构造，包含所有可用资源。

> ⚠️ **信任模型**：插件与宿主运行在同一 Node 进程内，拥有宿主级代码执行权限（db、env、文件系统均可达）。
> 权限声明仅用于控制台展示与扩展点过滤，**无法**限制同进程代码的实际行为。安装第三方插件前应审查其来源与代码；
> 真正的不可信插件隔离需要独立进程 / 容器级安全边界。声明了 `critical: true` 的 `apiMiddleware` 失败时会拒绝请求（503），
> 普通 `apiMiddleware` 失败仅记录日志并放行。

| 字段 | 类型 | 说明 |
|------|------|------|
| `ctx.db` | `HostPrismaClient` | **主数据库**（Prisma 客户端），包含 Post、Category、Tag、Comment、Page 等全部业务表 |
| `ctx.analytics` | `HostPrismaClient` | **独立访问数据库**（Prisma），包含 PageView、Visit 等统计表 |
| `ctx.pluginDb` | `PluginDatabase` | **插件独立 SQLite**（懒加载，只有访问时才创建文件），see §5 |
| `ctx.pluginJson` | `PluginJsonStore` | **插件 JSON 运行数据**（`data/plugins-json/<slug>.run.json`），see §6 |
| `ctx.config` | `Record<string, any>` | **插件配置**（`data/plugins-json/<slug>.config.json` 的当前值） |
| `ctx.site` | `HostSiteSetting` | **站点设置**（title、description、keywords 等） |
| `ctx.slug` | `string` | 插件自身 slug |
| `ctx.version` | `string` | 插件自身版本号 |
| `ctx.env` | `Record<string, string \| undefined>` | `process.env` 环境变量 |
| `ctx.logger` | `PluginLogger` | 日志工具（带统一前缀 `[Plugin:<slug>]`） |
| `ctx.emitEvent` | `(name: string, data: unknown) => void` | 进程内事件总线（发布） |
| `ctx.events` | `PluginEventBus`（0.3.3 起） | 订阅事件：`on / once / off`；插件卸载或重载时监听器自动清理 |
| `ctx.scheduler` | `PluginScheduler`（0.3.6 起） | 注册系统级定时任务：`register / list`；插件卸载或重载时其任务自动清理 |

**事件总线用法**（事件名用命名空间风格如 `post.created`，插件自定义事件建议加 `<slug>.` 前缀）：

```ts
export default function (ctx) {
  const off = ctx.events.on('post.created', (data) => { /* ... */ });  // 返回取消订阅函数
  ctx.events.once('post.created', handler);                            // 一次性订阅
  ctx.events.off('post.created', handler);                             // 取消订阅（省略 handler 移除本插件对该事件的全部监听）
  ctx.emitEvent('post.created', post);                                 // 发布（同步派发，异步 handler 的拒绝只记日志）
}
```

#### PluginScheduler — 系统级定时任务

宿主只有一个统一节拍器（20 秒），系统内置任务与插件任务共用，任务状态统一采集：

```ts
interface PluginScheduler {
  register: (options: SchedulerRegisterOptions) => () => void;  // 返回取消注册函数
  list: () => SchedulerTaskInfo[];                              // 查看全部任务（含系统内置）
}

interface SchedulerRegisterOptions {
  id?: string;              // 唯一标识，缺省由 source + name 生成；同 id 重复注册视为更新
  name: string;             // 任务名（监视页展示）
  description?: string;     // 任务说明
  intervalSeconds: number;  // 执行间隔（秒），小于 20 按 20 处理
  runOnStart?: boolean;     // 注册后立即执行一次
  handler: () => void | Promise<void>;
}

interface SchedulerTaskInfo {
  id: string; name: string; description?: string;
  source: string;           // system（系统内置）或 plugin:<slug>
  intervalSeconds: number; running: boolean;
  runCount: number; errorCount: number;
  lastStatus: 'ok' | 'error' | null;
  lastRunAt: string | null; lastDurationMs: number | null; lastError: string | null;
  nextRunAt: string | null;
}
```

**用法**：注册任务，插件重载/卸载时宿主按 `plugin:<slug>` 自动注销

```ts
export default function (ctx) {
  ctx.scheduler.register({
    name: '清理过期缓存',
    description: '每小时删除超过 7 天的缓存文件',
    intervalSeconds: 3600,
    runOnStart: false,
    handler: async () => { /* 任务逻辑，抛错会被记录到任务的 lastError */ },
  });
  return {};
}
```

内置任务（来源均为 `system`）：`system:publish-scheduled`（20 秒，定时发布）、`system:analytics-aggregate`（60 秒，访问统计聚合）、`system:wal-checkpoint`（30 分钟，WAL 合并）。全部任务可在后台「系统 → 定时任务」（`/console/system/scheduler`）查看来源、间隔、执行次数与最近一次结果。

#### PluginDatabase — 插件独立 SQLite

```ts
interface PluginDatabase {
  prepare(sql: string): PluginDbStatement;   // 预编译语句
  exec(sql: string): unknown;                // 执行 DDL/DML
  pragma(source: string, options?: unknown): unknown;
}

interface PluginDbStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;        // 查一行
  all(...params: unknown[]): unknown[];      // 查多行
}
```

#### PluginJsonStore — JSON 文件存储

```ts
interface PluginJsonStore {
  get(): Promise<Record<string, any>>;                                    // 读整个文件
  set(patch: Record<string, any>): Promise<Record<string, any>>;          // 浅合并写入
  replace(data: Record<string, any>): Promise<void>;                     // 整体覆盖
}
```

#### HostPrismaClient — 主数据库模型速查

引擎启动时会扫描 Prisma schema 把所有模型挂到 `ctx.db` 上，典型可用模型：

| 模型 | 说明 |
|------|------|
| `ctx.db.post` | 博客文章 |
| `ctx.db.category` | 分类 |
| `ctx.db.tag` | 标签 |
| `ctx.db.comment` | 评论 |
| `ctx.db.page` | 独立页面 |
| `ctx.db.saying` | 说说 |
| `ctx.db.gallery` / `ctx.db.photo` | 相册 & 照片 |
| `ctx.db.friendLink` | 友链 |
| `ctx.db.menu` | 菜单 |
| `ctx.db.user` / `ctx.db.role` / `ctx.db.permission` | 用户系统 |
| `ctx.db.plugin` | 插件记录 |
| `ctx.db.theme` | 主题记录 |
| `ctx.db.siteSetting` | 站点设置 |
| `ctx.db.backupRecord` | 备份记录 |
| `ctx.db.email` | 邮件记录 |

`ctx.analytics` 上有：`pageView`、`visit` 等统计表。

---

### 5. 扩展点（ExtensionHandlers）

插件入口返回的对象可以实现以下扩展点。按功能分组：

#### 5.1 生命周期

| 扩展点 | 签名 | 说明 |
|--------|------|------|
| `onMount` | `(ctx) => void \| Promise<void>` | 所有插件加载完毕后依次调用，做一次性初始化 |

#### 5.2 文章相关

| 扩展点 | 签名 | 说明 |
|--------|------|------|
| `beforeSavePost` | `(post, meta) => void \| Promise<void>` | 文章保存前拦截，可通过 `meta.patch` 修改待写字段 |
| `afterSavePost` | `(post) => void \| Promise<void>` | 文章保存后回调 |
| `beforeDeletePost` | `(postId) => void \| Promise<void>` | 文章删除前拦截 |
| `onGenerateMetadata` | `({ metadata, post }) => Record<string, unknown>` | 生成/覆盖文章元数据（OG、Twitter Card 等） |
| `onRenderMarkdown` | `(content: string) => string \| Promise<string>` | **Markdown 渲染管线**，在统一 renderer 之前/之后处理 HTML 字符串 |
| `excerptGenerator` | `(content: string, length: number) => string \| Promise<string>` | 自定义摘要生成算法（覆盖默认截断） |

#### 5.3 评论相关

| 扩展点 | 签名 | 说明 |
|--------|------|------|
| `beforeCommentApprove` | `(comment) => 'PENDING' \| 'APPROVED' \| 'REJECTED' \| { status, reason? } \| void` | 评论审核拦截，返回值决定审核状态，`reason` 写入拒绝原因 |
| `afterCommentReviewed` | `(review) => void \| Promise<void>` | 审核完成回调（单个与批量审核都会触发），用于同步外部系统 |

`beforeCommentApprove` 的 comment 参数：

```ts
{
  postId: string;
  targetKey?: string | null; // 非文章/页面的挂载点（如 links）
  userId: string;
  content: string;
  parentId?: string | null;
  ip?: string;
  userAgent?: string;
  // 主程序按站点「评论审核」开关与当前用户权限算出的默认状态
  defaultStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
}
```

`afterCommentReviewed` 的 review 参数：

```ts
{
  commentId: string;
  from: 'PENDING' | 'APPROVED' | 'REJECTED';
  to: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewerId: string;
  reason?: string | null;
}
```

#### 5.4 页面浏览

| 扩展点 | 签名 | 说明 |
|--------|------|------|
| `onPageView` | `({ path, ip, sessionId }) => void \| Promise<void>` | 每次 PV 事件触发（sendBeacon → 内存队列 → 批量 flush 时触发） |

#### 5.5 头部/底部注入

| 扩展点 | 签名 | 说明 |
|--------|------|------|
| `injectHead` | `() => (string \| ReactNode)[]` | 注入 `<head>` 内（追加 `<script>`、`<meta>` 等） |
| `injectFooter` | `() => (string \| ReactNode)[]` | 注入页面底部 |

#### 5.6 内容注入（组件型）

| 扩展点 | 返回 | 说明 |
|--------|------|------|
| `injectPostContent` | `ComponentType[]` | 文章详情页底部追加块（每个组件独立渲染为 HTML） |
| `injectCommentWidget` | `ComponentType \| null` | 替换默认评论组件（**第一个**返回非 null 的插件生效） |

#### 5.7 后台 UI 扩展

| 扩展点 | 返回 | 说明 |
|--------|------|------|
| `dashboardWidget` | `DashboardWidgetDef[]` | 仪表盘卡片 |
| `dashboardQuickAction` | `QuickActionDef[]` | 仪表盘快捷入口 |
| `injectSidebarWidget` | `SidebarWidgetDef[]` | 前台侧栏小组件（按 order 排序） |
| `injectHeaderAction` | `HeaderActionDef[]` | 前台顶栏按钮 |
| `editorCreate` | `EditorActionDef[]` | 编辑器工具栏按钮 |
| `postListItemOperation` / `pageListItemOperation` / `commentListItemOperation` / `replyListItemOperation` / `pluginListItemOperation` / `themeListItemOperation` / `attachmentListItemOperation` / `backupListItemOperation` | `ListItemOperationDef[]` | 后台各列表的每行操作按钮 |
| `postListItemField` / `pageListItemField` / `pluginListItemField` | `ListItemFieldDef[]` | 后台列表追加列 |
| `pluginDetailTab` / `themeListTab` / `attachmentSelectorTab` / `pluginInstallTab` / `backupTab` / `userDetailTab` | `TabDef[]` | 后台详情页 Tab |
| `userContentSection` | `UserContentSectionDef[]` | 后台用户详情「内容」分块：插件提交的内容（收藏 / 投稿等）排在系统六类之后，数量与分页由宿主渲染 |
| `customAdminRoutes` | `(AdminRouteDef \| AdminNestedNavDef)[]` | 后台自定义页面（自动挂到 `/console/plugin-ext/<slug>/...`）；可用 `parent` 塞进侧栏嵌套折叠项，或用 `AdminNestedNavDef` 自建嵌套项 |
| `customFrontendRoutes` | `FrontendRouteDef[]` | 前台自定义页面 |
| `customUcRoutes` | `UcRouteDef[]` | 个人中心自定义页面（`/uc/p/<slug>/<path>`，按权限点控制） |
| `customApi` | `CustomApiRouteDef[]` | 自定义 API 路由（直接接入 Next.js Request handler） |
| `sitemapSources` | `SitemapSourceDef[]` | 向 `sitemap.xml` 注册内容来源，每组在「设置 → 运维 → Sitemap 内容来源」可单独开关 |

```ts
sitemapSources: () => [
  {
    id: 'notes-pages', // 全局唯一，设置里按这个 id 记录是否展示
    name: '手记页面',
    urls: ['/notes', { url: '/notes/archive', changeFrequency: 'weekly', priority: 0.4 }],
  },
],
```

> 按钮可以自主渲染，入口通过上表扩展点声明即可；重点是按钮触发的操作必须在服务端校验权限——`permissions` 只控制按钮显不显示，`customApi` 的 `auth: true` 也只判断登录。完整规范见 `RainyNest_Dev/docs/PLUGIN_DEV.md` 的 4.10 节。

#### 5.8 搜索

| 扩展点 | 返回 | 说明 |
|--------|------|------|
| `searchProvider` | `SearchProvider` | 整体替换搜索实现（**第一个**启用的插件生效） |

```ts
interface SearchProvider {
  name: string;
  builtIn?: boolean;
  search: (query: string, options?: { limit?: number; offset?: number }) => Promise<SearchResult[]>;
}
interface SearchResult {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  snippet: string;
  score: number;
}
```

---

### 6. 自定义路由定义

#### AdminRouteDef — 后台页面

```ts
interface AdminRouteDef {
  path: string;                                    // 路由片段，如 "my-feature"
  title: string;                                   // 菜单显示名
  icon?: string;                                   // Lucide 图标名（侧栏固定 Puzzle）
  group?: string;                                  // 归入的侧栏分组（默认 "插件"）
  parent?: string;                                 // 塞进某个嵌套折叠项（如 "更多"），不存在则新建
  hideSidebar?: boolean;                           // 是否隐藏侧栏
  children?: AdminRouteDef[];                      // 可选一层子菜单：父菜单自身可跳转 同时可展开子项（Halo 风格）
  component: () => Promise<{ default: ComponentType }>;  // 异步加载组件
}

// 自建侧栏嵌套折叠项（二级按钮），自身不挂页面
interface AdminNestedNavDef {
  title: string;
  group?: string;
  children: AdminRouteDef[];                       // 只支持一层子菜单
}
```

侧栏嵌套规则：

- `parent: '更多'` 把入口塞进「系统」分组里已有的嵌套项，展开后作为缩进子项。
- 同名嵌套项不存在时，宿主在目标分组按 `parent` 标题新建一个。
- `AdminNestedNavDef` 用于一次自建嵌套项并塞多个入口；同名项会合并子项。
- 带 `path` 的 `AdminRouteDef` 也可以带 `children`：父菜单可点击跳转 同时支持展开子菜单（Halo 风格），子项页面同样可访问。
- 嵌套项只是入口，按钮触发的写操作仍须在服务端接口校验权限。

#### FrontendRouteDef — 前台页面

```ts
interface FrontendRouteDef {
  path: string;                                    // 路径片段
  title: string;
  ssr?: boolean;                                   // 是否 SSR
  component: () => Promise<{ default: ComponentType }>;
}
```

#### CustomApiRouteDef — API 路由

```ts
interface CustomApiRouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;                                    // 如 "/api/my-plugin/xxx"
  handler: (req: Request) => Promise<Response>;
  auth: boolean;                                   // 是否要求登录
}
```

---

### 7. 宿主侧辅助函数（非插件 SPI，但插件实现中常用）

宿主不暴露这些 API 给插件，但插件可以通过 `ctx.db` / `ctx.pluginDb` / `ctx.pluginJson` 实现同等能力。以下是引擎内部导出的工具，供宿主核心代码使用：

| 函数 | 文件 | 说明 |
|------|------|------|
| `bootPlugins()` | `lib/plugin/engine.ts` | 扫描 + 加载所有启用插件 + 执行 onMount |
| `fireExtensionPoint(point, ...args)` | 同上 | 触发函数型扩展点，返回所有插件结果数组 |
| `firstWins(point, ...args)` | 同上 | 触发扩展点，取第一个有效返回值（覆盖类场景） |
| `getPluginSearchProvider()` | 同上 | 获取 searchProvider（对象型扩展点） |
| `getPluginSidebarWidgets()` | 同上 | 获取 injectSidebarWidget（收集所有 + 排序） |
| `getPluginFrontendRoutes()` | 同上 | 获取 customFrontendRoutes |
| `getLoadedPlugins()` | 同上 | 获取当前已加载插件列表（只读） |
| `getPluginNavItems()` | `lib/plugin/admin.ts` | 汇总 customAdminRoutes 为后台侧栏菜单 |
| `collectInjectFooter()` | `lib/plugin/ui.ts` | 收集 injectFooter 结果 |
| `collectPostContentHtml()` | 同上 | 收集 injectPostContent，统一渲染为 HTML 字符串 |
| `getCommentWidgetHtml()` | 同上 | 获取 injectCommentWidget 渲染结果 |
| `collectDashboardWidgets()` | 同上 | 收集 dashboardWidget 并渲染 |
| `collectPostOperations()` | 同上 | 收集 postListItemOperation |
| `resolvePluginTemplate(pluginSlug, templateName)` | `lib/plugin/theme-integration.ts` | 主题优先解析插件模板（先查主题覆盖 → 回退插件自带） |

---

## 第二部分：主题 API

### 1. 主题目录结构

```
scripts/themes/<slug>/
├── theme.json                    # 元数据 + 配置 schema（必填）
├── theme.js                      # 配置 → CSS 变量映射（可选）
├── templates/                    # 主题覆盖的前台页面模板（可选，见 §5）
│   ├── layout.tsx                # 整体壳（Header/Sidebar/Footer 摆放）
│   ├── home.tsx                  # 首页
│   ├── post-list.tsx             # 博客列表
│   ├── post.tsx                  # 文章详情（旧名 post-detail.tsx 兼容）
│   ├── page.tsx                  # 独立页面
│   ├── archive.tsx               # 归档
│   ├── categories.tsx            # 分类列表
│   ├── category.tsx              # 分类详情
│   ├── tags.tsx                  # 标签列表
│   ├── tag.tsx                   # 标签详情
│   ├── search.tsx                # 搜索
│   ├── moments.tsx               # 说说列表
│   ├── moment.tsx                # 说说详情
│   ├── links.tsx                 # 友链
│   ├── gallery.tsx               # 相册列表
│   ├── photo.tsx                 # 相册详情
│   ├── error.tsx                 # 404
│   └── plugins/<pluginSlug>/     # 覆盖插件模板（Halo 风格"主题优先"）
│       └── my-widget.tsx
├── assets/                       # 静态资源
│   ├── main.css
│   └── ...
└── components/                   # 主题自带组件（可选）
    └── ...
```

### 2. theme.json 字段

```jsonc
{
  "slug": "default",
  "name": "默认主题",
  "version": "1.0.0",
  "description": "RainyNest 内置默认主题",
  "author": "RainyNest Team",
  "preview": "/themes/default/preview.png",
  "minRainyNestVersion": "1.0.0",
  "maxRainyNestVersion": "2.0.0",
  "routes": [{ "path": "timeline", "title": "时间线" }],
  "supports": ["dark-mode", "custom-css"],
  "configSchema": {
    "colors": {
      "label": "配色",
      "fields": {
        "primary": { "label": "主色", "type": "color", "default": "#3b82f6" },
        "accent":  { "label": "强调色", "type": "color", "default": "#8b5cf6" }
      }
    },
    "layout": {
      "label": "布局",
      "fields": {
        "sidebarPosition": { "label": "侧栏位置", "type": "select", "options": ["left", "right"], "default": "right" }
      }
    },
    "advanced": {
      "label": "高级",
      "fields": {
        "customCss": { "label": "自定义 CSS", "type": "textarea", "default": "" },
        "customJs":  { "label": "自定义 JS",  "type": "textarea", "default": "" }
      }
    }
  }
}
```

### 3. theme.js — 配置到 CSS 变量的映射

可选模块，当主题需要把用户配置（configSchema 中的字段）转换为注入到 `<html>` 上的 CSS 变量时提供：

```js
// scripts/themes/<slug>/theme.js
module.exports = {
  configToCssVariables(config) {
    return {
      '--rn-color-primary': config.colors?.primary ?? '#3b82f6',
      '--rn-color-accent':  config.colors?.accent  ?? '#8b5cf6',
      '--rn-sidebar-pos':   config.layout?.sidebarPosition ?? 'right',
      '--rn-font-body':     config.typography?.body ?? 'HarmonyOS Sans, system-ui, sans-serif',
    };
  },
};
```

宿主启动时会：
1. 从 DB 读当前激活主题（`Theme.isActive = true`）
2. 合并 `theme.json` 的 configSchema 默认值 + DB 存储的用户值
3. 调 `configToCssVariables(mergedConfig)` 生成 `cssVars`
4. 注入到 `<html style="...">` + `<head>` 里

### 4. 宿主侧主题 API（lib/theme.ts 导出）

| 函数 | 说明 |
|------|------|
| `scanInstalledThemes()` | 扫描 `scripts/themes/` 下所有主题，返回 ThemeMeta[] |
| `getActiveTheme()` | 获取当前激活主题（带 30 秒进程内缓存），返回 ActiveTheme \| null |
| `clearThemeCache()` | 清空主题缓存（切换主题 / 改配置后调用） |
| `mergeWithDefault(schema, userConfig)` | 辅助：schema 默认值 + 用户配置合并 |

```ts
interface ThemeMeta {
  slug: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  preview?: string;
  minRainyNestVersion?: string;       // 最低核心版本（不满足则主题不可加载、不可激活）
  maxRainyNestVersion?: string;       // 最高核心版本（含），超出同样不可加载
  routes?: ThemeRouteDef[];           // 主题自定义路由（0.3.4 起），挂载 /t/<path>
  supports: string[];
  configSchema: Record<string, any>;
}

interface ActiveTheme extends ThemeMeta {
  dbId: string;                       // 数据库记录 id
  config: Record<string, any>;        // 合并后的完整配置
  cssVars: Record<string, string>;    // 已转成 CSS 变量
  customCss?: string;                 // 用户自定义 CSS
  customJs?: string;                  // 用户自定义 JS
}
```

### 5.1 主题自定义前台路由（themeRoutes，0.3.4 起）

主题可在 `theme.json` 声明 `routes: [{ "path": "timeline", "title": "时间线" }]` 并提供 `templates/routes/timeline.tsx`（Props：`ThemeRouteTemplateProps { site, config }`），宿主通过 `app/(site)/t/[...path]/page.tsx` 挂载到 **`/t/<path>`**，自动套用主题 layout 壳。

- 加载优先级同系统模板：构建期注册表（支持 `@/` 别名与 `'use client'`）→ 运行时 esbuild 兜底；`resolveThemeRouteTemplate()` 在 [lib/theme/templates.ts](lib/theme/templates.ts)。
- 前台导航**不自动注入菜单**（对齐 Halo）：管理员在后台「菜单管理」手动添加菜单项，URL 填 `/t/<path>`。
- 未声明或主题不兼容核心版本时，`/t/*` 一律 404；路由仅支持单段路径。

### 6. 主题覆盖系统页面模板（lib/theme/templates.ts）

主题在 `scripts/themes/<slug>/templates/<name>.tsx` 放置模板即可覆盖对应页面，存在即覆盖系统内置渲染；已安装主题走构建期注册表，新装未重启的走运行时 esbuild 兜底，编译失败都会自动回退内置模板。

**编译模式（混合）**：

- **构建期注册表（默认）**：`predev` / `prebuild` 会执行 `scripts/generate-theme-registry.js`，扫描已安装主题的 `templates/*.tsx` 并生成静态 import 注册表 `lib/theme/generated-templates.ts`。这些模板按普通 Next 模块编译，**完整支持 `@/` 路径别名与 `'use client'` 客户端组件**。
- **运行时兜底**：主题刚安装、尚未重启 dev/build 时，模板不在注册表中，会退回 esbuild 运行时编译。此模式仅支持服务端 TSX，不能使用 `@/` 与 `'use client'`；重启一次后自动升级为构建期模式。
- 手动刷新注册表：`npm run theme:registry`（之后仍需重启 dev）。

**规则**：
- 服务端模板可 import `next/link`、`lucide-react`、`@/lib/...` 等；客户端组件需在文件顶部写 `'use client'`。
- 客户端模板的 props 必须可序列化；`slots` 里的 ReactNode 由宿主预渲染，可直接摆放。
- 评论表单、TOC、灯箱、分页等交互区块仍然以 `slots` 提供，主题既可复用，也可用 `'use client'` 自己实现。

**模板名与契约**（Props 类型定义在 `lib/theme/templates.ts`）：

| 模板文件 | Props | 关键数据 / 插槽 |
|----------|-------|-----------------|
| `layout.tsx` | `LayoutTemplateProps` | `site`、`menus`、`header`、`sidebar`、`footer`、`footerNodes`、`children` |
| `home.tsx` | `HomeTemplateProps` | `site`、`posts`、`total`、`slots.posts` |
| `post-list.tsx` | `PostListTemplateProps` | `posts`、`page`、`totalPages`、`slots.list`、`slots.pagination` |
| `post.tsx` | `PostDetailTemplateProps` | `post`、`html`、`commentsCount`、`slots.tocMobile/tocDesktop/comments/contentBlocks` |
| `page.tsx` | `PageTemplateProps` | `page`（title/summary/html）、`slots.contentBlocks` |
| `archive.tsx` | `ArchiveTemplateProps` | `total`、`years[]` |
| `categories.tsx` | `CategoriesTemplateProps` | `categories[]` |
| `category.tsx` | `CategoryTemplateProps` | `category`、`posts`、`slots.list` |
| `tags.tsx` | `TagsTemplateProps` | `tags[]` |
| `tag.tsx` | `TagTemplateProps` | `tag`、`posts`、`slots.list` |
| `search.tsx` | `SearchTemplateProps` | `query`、`results[]`、`slots.form` |
| `moments.tsx` | `MomentsTemplateProps` | `moments[]`、`slots.list` |
| `moment.tsx` | `MomentTemplateProps` | `moment`、`prev`、`next`、`slots.lightbox` |
| `links.tsx` | `LinksTemplateProps` | `links[]`、`slots.list` |
| `gallery.tsx` | `GalleryTemplateProps` | `galleries[]`、`slots.list` |
| `photo.tsx` | `PhotoTemplateProps` | `gallery`、`photos[]`、`slots.grid` |
| `error.tsx` | `ErrorTemplateProps` | `status`、`title`、`message` |

文章详情示例：

```tsx
// scripts/themes/<slug>/templates/post.tsx
export default function PostDetail({ post, html, slots }) {
  return (
    <div>
      <h1>{post.title}</h1>
      <div className="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />
      {slots.contentBlocks}
      {slots.comments}
    </div>
  );
}
```

整体壳层示例（可把侧栏放左侧、隐藏页脚等）：

```tsx
// scripts/themes/<slug>/templates/layout.tsx
export default function ThemeLayout({ site, header, sidebar, footer, footerNodes, children }) {
  return (
    <div className="min-h-screen flex flex-col">
      {header}
      <div className="mx-auto flex w-full max-w-7xl gap-8 px-4 py-8">
        {sidebar}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      {footer}
      {footerNodes}
    </div>
  );
}
```

**宿主 API**：

| 函数 | 说明 |
|------|------|
| `resolveSystemTemplate<T>(name)` | 按激活主题解析模板，无则 null |
| `resolveSystemTemplateForTheme<T>(slug, name)` | 按指定主题解析（预览用） |
| `resolveThemeTemplate(relPath, cacheName)` | 解析主题 `templates/` 下任意相对路径 |
| `loadTsxModule(absPath, cacheName)` | 运行时编译任意 TSX 文件 |
| `listThemeTemplateFiles(slug)` | 列出主题已提供的系统模板名 |

**PostDetailTemplateProps 细节**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `post.title / author / views / allowComment` | 基础字段 | 文章信息 |
| `post.date` | `Date` | 发布时间（无则创建时间） |
| `post.readingMinutes` | `number` | 预计阅读时间（分钟，宿主统一估算，至少 1） |
| `post.wordCount` | `number` | 正文字数（中日韩按字计，英文按词计） |
| `post.category` | `{name, slug} \| null` | 分类 |
| `post.tags` | `{name, slug}[]` | 标签 |
| `post.coverImage` | `string \| null` | 封面 |
| `html` | `string` | Markdown 渲染后 HTML（含插件管线） |
| `commentsCount` | `number` | 已通过评论数 |
| `slots.tocMobile / tocDesktop` | `ReactNode` | 移动/桌面端目录 |
| `slots.comments` | `ReactNode` | 评论区（已处理关闭评论与插件替换） |
| `slots.contentBlocks` | `ReactNode \| null` | 插件文末追加块 |
| `slots.related` | `ReactNode \| null` | 相关文章（宿主按共享标签/分类推荐，空则 null） |

主题模板中的 Tailwind class 由 `tailwind.config.ts` 的 `./scripts/themes/**/templates/**` 扫描生成，自定义新 class 后需重启 dev/build 一次。在线预览走 `/preview?theme=<slug>`，若目标主题提供 `home.tsx` 会直接渲染该模板。

### 7. 主题覆盖插件模板（theme-integration.ts）

Halo 风格「主题优先」设计：主题可以选择性覆盖任何插件的默认 UI 模板。

```
scripts/themes/<themeSlug>/templates/plugins/<pluginSlug>/<name>.tsx
                                         ↓ 优先查找
scripts/plugins/<pluginSlug>/templates/<name>.tsx
                                         ↓ 回退
```

宿主侧调用：

```ts
import { resolvePluginTemplate } from '@/lib/plugin/theme-integration';
const mod = await resolvePluginTemplate('code-highlight', 'stats-card');
// 主题覆盖存在 → 返回主题的 tsx 模块
// 否则 → 返回插件自带的 tsx 模块
// 都没有 → 返回 null
```

### 8. 主题与插件协作示意

```
┌─────────────────────────────────────────────────────┐
│                   RainyNest 宿主                      │
│                                                       │
│  getActiveTheme() → cssVars → 注入 <html style>       │
│  collectInjectFooter() → 插件结果 → 注入页面底部       │
│  resolvePluginTemplate('code-highlight', 'card')      │
│    → 主题覆盖存在? ── YES ── import 主题模板          │
│    →                 NO  ── import 插件自带模板        │
└─────────────────────────────────────────────────────┘
   ▲ 主题通过 CSS 变量控制视觉
   │
   │   插件通过 ExtensionHandlers 扩展行为
   └─────────────────────────────────────────────────────┘
```

---

## 附录：完整扩展点速查表

| 扩展点 | 类型 | 触发方式 | 覆盖策略 |
|--------|------|---------|---------|
| `onMount` | 生命周期 | 所有插件加载后依次调用 | - |
| `beforeSavePost` | 拦截器 | 文章保存前 | - |
| `afterSavePost` | 回调 | 文章保存后 | - |
| `beforeDeletePost` | 拦截器 | 文章删除前 | - |
| `onGenerateMetadata` | 生成器 | 渲染前生成 meta | 聚合合并 |
| `onRenderMarkdown` | 管线 | Markdown → HTML | 依次处理 |
| `excerptGenerator` | 生成器 | 生成摘要 | **first wins** |
| `beforeCommentApprove` | 审核器 | 评论提交后 | 第一个有效返回值 |
| `afterCommentReviewed` | 回调 | 审核动作完成后 | - |
| `onPageView` | 事件 | 每次 PV | - |
| `injectHead` | 注入 | `<head>` 内 | 聚合 |
| `injectFooter` | 注入 | 页面底部 | 聚合 |
| `injectPostContent` | 组件 | 文章详情底部 | 聚合渲染 |
| `injectCommentWidget` | 组件 | 评论区 | **first wins** |
| `dashboardWidget` | 组件 | 后台仪表盘 | 聚合渲染 |
| `injectSidebarWidget` | 组件 | 前台侧栏 | 聚合 + order 排序 |
| `postListItemOperation` | 定义 | 后台文章列表行 | 聚合 |
| `customAdminRoutes` | 定义 | 后台菜单 + 页面 | 聚合挂载 |
| `customFrontendRoutes` | 定义 | 前台页面 | 聚合挂载 |
| `customUcRoutes` | 定义 | 个人中心页面 | 聚合挂载 + 服务端权限校验 |
| `customApi` | 定义 | API 路由 | 聚合挂载 |
| `searchProvider` | 对象 | 搜索调用 | **first wins** |
