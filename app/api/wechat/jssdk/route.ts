// app/api/wechat/jssdk/route.ts — 微信公众号 JS-SDK 签名参数
// 匿名开放原因：微信内置浏览器里的页面无论访客是否登录都要先拿签名才能改写分享信息，
// 接口只回传 AppID 与签名参数（不下发 AppSecret），且 url 已限定为本站域名，
// 不能当成任意外部域名的开放签名代理。
import { NextResponse, NextRequest } from 'next/server';
import { getSiteSetting } from '@/lib/site';
import { getWechatJsSdkConfig } from '@/lib/wechat/jssdk';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  const appId = (site.wechatAppId || '').trim();
  const appSecret = (site.wechatAppSecret || '').trim();
  if (!site.wechatShareEnabled || !appId || !appSecret) {
    return NextResponse.json({ error: '微信分享未启用' }, { status: 400 });
  }

  // url 必须是本站页面的完整地址（微信按去掉 # 后的地址签名）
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
    const config = await getWechatJsSdkConfig(appId, appSecret, raw.split('#')[0]);
    // 调试模式：前端把 debug 传给 wx.config，微信内会弹层显示 config 校验结果
    return NextResponse.json({ ...config, debug: site.wechatShareDebugMode === true });
  } catch (err) {
    const e = err as { errcode?: number; message?: string };
    console.error('[api/wechat/jssdk] sign failed:', err);
    return NextResponse.json(
      { error: e?.message || '获取微信签名失败', errcode: e?.errcode ?? null },
      { status: 502 }
    );
  }
}
