// lib/plugin/ip-api.ts — 插件 IP 归属地接口（ctx.ip）
// 类型与 @rainynest/plugin-types 0.4.0 的 PluginIpApi 对齐；只读，基于宿主本地 ip2region 库
import { lookupIp } from '@/lib/geo/ip';

export interface PluginIpLocation {
  ip: string;
  /** 国家/地区，如「中国」 */
  country: string | null;
  /** 省/州 */
  region: string | null;
  /** 城市 */
  city: string | null;
  /** 运营商，可能为空 */
  isp: string | null;
  /** 拼好的展示文本：中国 江苏省 南京市 · 电信；内网地址为「内网地址」 */
  location: string | null;
  /** 内网 / 回环 / 保留地址 */
  internal: boolean;
}

export interface PluginIpApi {
  /** 查询单个 IP 归属地；非法或未收录返回各字段为 null 的结果，不抛错 */
  lookup(ip: string): Promise<PluginIpLocation>;
  /** 批量查询（自动去重，单次最多 50 个） */
  lookupMany(ips: string[]): Promise<PluginIpLocation[]>;
}

/** 插件使用的归属地视图：直接复用宿主统一服务的结果结构 */
export function createPluginIpApi(): PluginIpApi {
  return {
    async lookup(ip) {
      return lookupIp(ip);
    },

    async lookupMany(ips) {
      const unique = [...new Set(ips.map((ip) => ip.trim()).filter(Boolean))].slice(0, 50);
      return Promise.all(unique.map((ip) => lookupIp(ip)));
    },
  };
}
