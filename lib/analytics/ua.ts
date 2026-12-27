// lib/analytics/ua.ts — User-Agent 机器人识别（统计接口与在线卡片展示共用）
// bot 流量照常计入 PV 与在线，只是在卡片上打标记，不再直接丢弃。
const BOT_UA_RE = /bot|crawler|spider|crawl|slurp|bingpreview|headless|lighthouse|python-requests|curl|wget|httpclient/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  return !!ua && BOT_UA_RE.test(ua);
}

/** 常见爬虫归类：命中具体名称返回品牌名，命中机器人特征但认不出返回「其他爬虫」 */
const BOT_NAMES: [RegExp, string][] = [
  [/googlebot/i, 'Googlebot'],
  [/bingbot|bingpreview/i, 'Bingbot'],
  [/baiduspider/i, 'Baiduspider'],
  [/sogou/i, 'Sogou'],
  [/360spider|haosouspider/i, '360Spider'],
  [/yandex/i, 'YandexBot'],
  [/duckduckbot/i, 'DuckDuckBot'],
  [/applebot/i, 'Applebot'],
  [/petalbot/i, 'PetalBot'],
  [/bytespider/i, 'Bytespider'],
  [/gptbot/i, 'GPTBot'],
  [/claudebot|anthropic/i, 'ClaudeBot'],
  [/ccbot/i, 'CCBot'],
  [/ahrefsbot/i, 'AhrefsBot'],
  [/semrushbot/i, 'SemrushBot'],
  [/mj12bot/i, 'MJ12bot'],
  [/facebookexternalhit/i, 'Facebook'],
  [/twitterbot/i, 'Twitterbot'],
  [/curl/i, 'curl'],
  [/wget/i, 'wget'],
  [/python-requests/i, 'python-requests'],
  [/headless|lighthouse/i, 'Headless'],
];

export function botName(ua: string | null | undefined): string {
  if (!ua) return '未知';
  for (const [re, name] of BOT_NAMES) {
    if (re.test(ua)) return name;
  }
  return '其他爬虫';
}

/** 设备类型：日聚合与临时兜底统计共用同一套判断 */
export function deviceKind(ua: string | null | undefined): 'mobile' | 'desktop' | 'tablet' {
  const s = (ua || '').toLowerCase();
  if (s.includes('ipad') || s.includes('tablet')) return 'tablet';
  if (/mobile|android|iphone/.test(s)) return 'mobile';
  return 'desktop';
}
