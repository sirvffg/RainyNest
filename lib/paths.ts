// lib/paths.ts — 运行时数据根目录（唯一来源）
// 所有可变数据都放在 RN_DATA_DIR 下（默认 <项目根>/data），代码目录只放代码：
//   data/db             业务库 blog.db 与统计库 analytics.db
//   data/uploads        附件与评论图片
//   data/emoji-library  自建表情库素材
//   data/plugins-db     插件独立库
//   data/plugins-json   插件 JSON 数据
//   data/upload-chunks  分片上传临时目录
//   data/cache          主题模板等编译缓存
//   data/logs           定时任务运行日志（只保留一天）
//   data/backups        站点备份（可用 BACKUP_DIR 单独指定到其他磁盘）
// 扩展代码（scripts/plugins、scripts/themes）不属于可变数据，仍留在代码目录。
// 部署契约：Docker 只挂 /app/data 一个卷，Node 直连只需搬走/备份这一个目录。
import 'server-only';
import path from 'node:path';

/** 数据根目录：RN_DATA_DIR 优先（可绝对路径），默认 <项目根>/data */
export function dataRoot(): string {
  const custom = (process.env.RN_DATA_DIR || '').trim();
  return custom ? path.resolve(custom) : path.join(process.cwd(), 'data');
}

/** 业务库与统计库所在目录 */
export function dbDir(): string {
  return path.join(dataRoot(), 'db');
}

/** 附件与评论图片根目录（对外仍以 /uploads/... 访问） */
export function uploadsDir(): string {
  return path.join(dataRoot(), 'uploads');
}

/** 自建表情库素材根目录（对外仍以 /emoji-library/... 访问） */
export function emojiDir(): string {
  return path.join(dataRoot(), 'emoji-library');
}

/** 插件独立数据库目录 */
export function pluginsDbDir(): string {
  return path.join(dataRoot(), 'plugins-db');
}

/** 插件 JSON 数据目录 */
export function pluginsJsonDir(): string {
  return path.join(dataRoot(), 'plugins-json');
}

/** 分片上传临时目录 */
export function chunksDir(): string {
  return path.join(dataRoot(), 'upload-chunks');
}

/** 编译缓存根目录 */
export function cacheRoot(): string {
  return path.join(dataRoot(), 'cache');
}

/** 主题模板运行时编译缓存 */
export function themeTemplatesDir(): string {
  return path.join(cacheRoot(), 'theme-templates');
}

/** 运行日志根目录（目前只有定时任务使用） */
export function logsRoot(): string {
  return path.join(dataRoot(), 'logs');
}

/** 定时任务日志目录：每个任务按天一个文件 */
export function schedulerLogsDir(): string {
  return path.join(logsRoot(), 'scheduler');
}

/** 备份目录：BACKUP_DIR 优先（建议指向与数据根不同的磁盘），默认数据根下 */
export function backupsDir(): string {
  const custom = (process.env.BACKUP_DIR || '').trim();
  return custom ? path.resolve(custom) : path.join(dataRoot(), 'backups');
}

/** 主库文件路径 */
export function blogDbPath(): string {
  return path.join(dbDir(), 'blog.db');
}

/** 统计库文件路径 */
export function analyticsDbPath(): string {
  return path.join(dbDir(), 'analytics.db');
}
