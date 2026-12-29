# RainyNest 目录说明

> 按文件管理器顺序排列：文件夹在前、文件在后，各自按名称升序。
> 插件 / 主题**开发**源码（`packages/`、`ext-cli`、脚手架）在 `RainyNest_Dev` 工作区，本目录只放站点运行时。

## 一、文件夹

### `.git/`
Git 版本库，存提交历史与分支信息，不参与运行。

### `.next/`
Next.js 构建与缓存产物，`npm run dev` / `npm run build` 自动生成，可随时删除重建。Turbopack 在 Windows 上缓存损坏时（接口 404/500、vendor-chunks 缺失）删掉此目录重启即可。

### `.screenshots/`
自动化截图临时目录（内部 `tmp/`），仅调试用。

### `.trae/`
IDE 配置与规则目录：
- `rules/`：工作区规则，`project.md` 项目通用规则、`plugin.md` 插件更新流程
- `documents/`：方案文档（如 `theme-routes-plan.md`）
- `agents.md`：Agent 约定

### `app/`
Next.js App Router 全部路由，页面与接口都在这里。
- `(site)/`：前台页面组 —— 首页、`blog` 文章、`archive` 归档、`categories` 分类、`tags` 标签、`moments` 朋友圈、`gallery` 相册、`links` 友链、`search` 搜索、`profile` 个人主页、`pages` 独立页面、`p` 文章直达、`preview` 主题预览、`t` 主题自定义路由挂载点、`register` 注册、`forgot-password` 找回密码
- `api/`：全部 REST 接口 —— `auth` 登录注册、`posts`、`categories`、`tags`、`comments`、`moments`、`gallery`、`links`、`menu`、`pages`、`profile`、`upload`、`analytics` 统计、`cron` 定时发布、`console` 后台接口、`plugin` 插件、`slug-debug` 别名调试
- `console/`：后台管理界面 —— `posts` 文章、`pages` 页面、`categories`、`tags`、`comments`、`moments`、`gallery`、`links`、`attachments` 附件、`plugin-ext` 插件扩展、`system` 系统（站点设置、调度器、缓存等）、`tools` 工具
- `signin/`：登录页
- `themes/[slug]/[...path]/`：主题资源与模板路由
- 根文件：`layout.tsx` 全局布局、`globals.css` 全局样式、`error.tsx`、`not-found.tsx`、`robots.ts`、`sitemap.ts`

### `components/`
React 组件，按业务域分目录：
- `admin/`：后台 UI —— `ConsoleShell` 后台外壳、`Modal`、`ConfirmDialog`、`Toast`、`Select`、`Toggle`、`ImageInput`、`StatCard`、`ScheduleTimePicker` 定时选择器、`PostEditor`、`PageEditor`、`MomarkEditor` 编辑器封装
- `analytics/`：`AnalyticsBeacon` 访问统计埋点
- `comment/`：评论表单与评论列表
- `gallery/`：相册卡片、照片网格、灯箱
- `layout/`：前台布局 —— `Header`、`Footer`、`Sidebar`、`MobileNav`、`UserMenu`、`PluginHead`、`SidebarPluginWidgets`
- `link/`：友链卡片
- `markdown/`：`MarkdownRenderer` 渲染器、`CodeBlock`、`CopyButton`、`MomarkEnhancer` 内容增强
- `moments/`：朋友圈卡片
- `post/`：`PostCard`、`PostList`、`PostMeta`、`TableOfContents` 目录
- `seo/`：`JsonLd` 结构化数据
- `site/`：预留空目录

### `db/`
SQLite 数据与运行时数据：
- `blog.db`：主库（文章、用户、设置等）
- `analytics.db`：访问统计库（另有 `-shm` / `-wal` 附属文件）
- `backups/`：按时间戳命名的数据库备份
- `cache/theme-templates/`：主题模板运行时编译缓存
- `plugins-db/`：需要建表的插件独立数据库
- `plugins-json/`：插件配置 JSON（如 `announcement-bar.config.json`）

### `deploy/`
部署辅助配置，`nginx.conf` 为反向代理示例。

### `generated/`
Prisma 自动生成的客户端代码，`prisma/` 主库、`prisma/analytics/` 统计库。禁止手改，跑 `npm run prisma:generate` 重建。

### `lib/`
业务核心逻辑：
- 根文件：`auth.ts` 鉴权、`auth.config.ts`、`api-auth.ts` 接口鉴权、`prisma.ts` Prisma 单例、`site.ts` 站点设置、`theme.ts` 主题加载、`ext-installer.ts` 扩展安装器、`plugin-db.ts` 插件库连接、`image.ts` 图片处理、`mailer.ts` 邮件、`ldap.ts` LDAP 登录、`verification.ts` 验证码、`slug.ts` 别名、`session-store.ts`、`analytics.ts`
- `analytics/`：埋点聚合、地理信息、上报队列、统计调度
- `backup/`：备份逻辑与定时备份
- `cron/`：`publish-scheduled.ts` 定时发布
- `markdown/`：`processor.ts` 渲染处理、`comment.ts` 评论渲染、`reading-time.ts` 阅读时长
- `plugin/`：插件引擎 `engine.ts`、接口网关 `api-gate.ts`、后台注入 `admin.ts`、`json-store.ts`、`migrator.ts`、`role-templates.ts`、`semver.ts`、`theme-integration.ts`、`ui.ts`、`types.ts`
- `scheduler/`：系统级调度器（20 秒节拍，统一管理内置与插件任务）
- `search/`：搜索实现，`default-provider.ts` 基于 SQLite FTS
- `theme/`：`templates.ts` 模板加载、`generated-templates.ts` 构建期注册表

### `node_modules/`
依赖目录，含 npm 包 `@rainynest/plugin-types` 等，不手改。

### `prisma/`
主库定义：`schema.prisma`、`migrations/` 迁移历史、`seed.ts` 初始数据（默认管理员 `admin/admin123`）。

### `prisma-analytics/`
统计库独立工程：`analytics.prisma` 与 `migrations/`，与主库迁移互不影响。

### `public/`
浏览器可直接访问的静态资源：
- `fonts/`：字体
- `momark/`：Momark 编辑器全量资源，由 `scripts/sync-momark.js` 同步，不进 Git
- `uploads/`：用户上传文件

### `scripts/`
构建与运维脚本、安装态扩展产物：
- `plugins/`：已安装插件编译产物（`plugin.json` + `index.js` + `config.json`），含 `.bak-*` / `.deleted-*` 备份残留
- `themes/`：已安装主题（`theme.json`、`theme.js`、`theme.css`、`templates/`）
- `ensure-extensions.js`：启动前补齐内置扩展
- `generate-theme-registry.js`：生成主题模板注册表（predev / prebuild 自动执行）
- `init-analytics-db.js`：初始化统计库
- `init-fts.js`：初始化 SQLite 全文索引
- `seed-plugins-patch.ts`：插件种子数据补丁
- `sync-momark.js`：同步 Momark 资源到 `public/momark`

### `types/`
补充类型声明，`momark-core.d.ts` 为 Momark 模块类型。

### `上下文/`
需求与方案草稿归档：
- `查看项目可用命令.md`：常用命令速查
- `文章编辑器/`：编辑器相关讨论（输入抖动优化、Milkdown 换 Momark 方案、标签合并咨询）

## 二、文件

| 文件 | 作用 |
|---|---|
| `.dockerignore` | Docker 构建忽略清单 |
| `.env` | 环境变量（`AUTH_SECRET`、`EXT_DEV_TOKEN` 等） |
| `.env.example` | 环境变量模板 |
| `.gitignore` | Git 忽略规则 |
| `ARCHITECTURE-v3.md` | 现版架构文档 |
| `ARCHITECTURE.md` | 旧版架构文档 |
| `DIRECTORY_GUIDE.md` | 本文件 |
| `Dockerfile` | 镜像构建脚本 |
| `ecosystem.config.js` | PM2 进程守护配置 |
| `instrumentation.ts` | 服务启动钩子（定时任务注册、统计调度初始化） |
| `middleware.ts` | 全站中间件（路由网关、后台鉴权） |
| `next-env.d.ts` | Next.js 类型声明，自动生成 |
| `next.config.ts` | Next.js 配置（图片、重写、实验特性） |
| `package-lock.json` | 依赖锁定 |
| `package.json` | 依赖与脚本声明 |
| `PLUGIN_AND_THEME_API.md` | 插件与主题 API 文档 |
| `postcss.config.mjs` | PostCSS 配置 |
| `tailwind.config.ts` | Tailwind 配置（含插件产物扫描路径） |
| `tsconfig.json` | TypeScript 配置 |
| `tsconfig.tsbuildinfo` | TS 增量编译缓存，自动生成 |
| `vercel.json` | Vercel 部署配置 |

## 三、部署上传清单

```
必须上传：
  app/  components/  lib/  generated/  prisma/  prisma-analytics/  db/
  scripts/  public/  node_modules/（或服务器 npm install）
  package.json  package-lock.json  next.config.ts  tailwind.config.ts
  postcss.config.mjs  tsconfig.json  middleware.ts  instrumentation.ts  .env

可以不上传：
  ARCHITECTURE.md  ARCHITECTURE-v3.md  DIRECTORY_GUIDE.md  PLUGIN_AND_THEME_API.md
  .git/  .trae/  .screenshots/  .next/  tsconfig.tsbuildinfo  .env.example

服务器上要跑的：
  npm run build  →  npm run start   （或 PM2 / Docker 守护）
```

## 四、RainyNest_Dev（扩展开发工作区）

```
RainyNest_Dev/
├─ packages/                    扩展源码工程（插件 + 默认主题，自带 node_modules/tsconfig）
├─ tools/ext-cli/               @rainynest/ext CLI（new / build / pack / dev），已发布 npm
├─ tools/create-rainynest-ext/  脚手架（npm create rainynest-ext），已发布 npm
├─ scripts/                     Dev 内构建产物
├─ PLUGIN_THEME_PLAN.md         插件 / 主题包体系方案
└─ .npm-publish.npmrc           npm 发布令牌（gitignore）

流程：
  cd RainyNest_Dev/packages && npm run build   → 产物到 RainyNest_Dev/scripts
  ext dev <slug>                               → 热更新到站点（需站点 .env 的 EXT_DEV_TOKEN）
  ext pack <slug>                              → 产出 .rainy-plugin / .rainy-theme，后台上传安装
```
