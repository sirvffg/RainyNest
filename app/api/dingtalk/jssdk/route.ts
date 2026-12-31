// app/api/dingtalk/jssdk/route.ts — 钉钉 JSAPI 签名参数
// 匿名开放原因：钉钉容器内打开的页面无论访客是否登录都要先拿签名才能 dd.config，
// 接口只回传 corpId / agentId 与签名参数（不下发 AppSecret），且 url 已限定为本站域名，
// 不能当成任意外部域名的开放签名代理。
import { NextResponse, NextRequest } from 'next/server';
import { getSiteSetting } from '@/lib/site';
import { getDingtalkJsSdkConfig } from '@/lib/dingtalk/jssdk';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  const corpId = (site.dingtalkCorpId || '').trim();
  const agentId = (site.dingtalkAgentId || '').trim();
  const appKey = (site.dingtalkAppKey || '').trim();
  const appSecret = (site.dingtalkAppSecret || '').trim();
  if (!site.dingtalkShareEnabled || !corpId || !agentId || !appKey || !appSecret) {
    return NextResponse.json({ error: '钉钉分享未启用' }, { status: 400 });
  }

  // url 必须是本站页面的完整地址（钉钉按去掉 # 后的地址签名）
  const raw = req.nextUrl.searchParams.get('url') || '';
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ error: 'url 不合法' }, { status: 400 });
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return NextResponse.json({ error: 'url 不合法' }, { status: 403 });
  }
  let siteHost = '';
  try {
    siteHost = new URL(site.url || '').host.toLowerCase();
  } catch {
    siteHost = '';
  }
  if (!siteHost || target.host.toLowerCase() !== siteHost) {
    return NextResponse.json({ error: '只允许为本站页面签名' }, { status: 403 });
  }

  try {
    return NextResponse.json(
      await getDingtalkJsSdkConfig(appKey, appSecret, corpId, agentId, raw.split('#')[0])
    );
  } catch (err) {
    const e = err as { errcode?: number; message?: string };
    console.error('[api/dingtalk/jssdk] sign failed:', err);
    return NextResponse.json(
      { error: e?.message || '获取钉钉签名失败', errcode: e?.errcode ?? null },
      { status: 502 }
    );
  }
}
