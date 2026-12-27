// lib/analytics/ua.ts — User-Agent 机器人识别（统计接口与在线卡片展示共用）
// bot 流量照常计入 PV 与在线，只是在卡片上打标记，不再直接丢弃。
const BOT_UA_RE = /bot|crawler|spider|crawl|slurp|bingpreview|headless|lighthouse|python-requests|curl|wget|httpclient/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  return !!ua && BOT_UA_RE.test(ua);
}
