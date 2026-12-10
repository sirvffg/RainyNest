/**
 * 页面动态段在部分 Next 版本下会保留百分号编码（如 %E6%B8%B2），
 * 统一解码后再用于数据库查询；已解码的值原样返回。
 */
export function decodeRouteSlug(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
