// app/api/auth/social/wecom-third/notify/route.ts — 企业微信第三方应用数据回调（接收 suite_ticket）
import { NextResponse, NextRequest } from 'next/server';
import { getSiteSetting } from '@/lib/site';
import { setWecomSuiteTicket } from '@/lib/social-oauth-store';
import { decryptWecomMessage, extractXmlTag, verifyWecomSignature } from '@/lib/wecom-crypt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getWecomThirdConfig(site: {
  oauthWecomThirdSuiteId?: string | null;
  oauthWecomThirdToken?: string | null;
  oauthWecomThirdEncodingAesKey?: string | null;
}) {
  const suiteId = (site.oauthWecomThirdSuiteId || '').trim();
  const token = (site.oauthWecomThirdToken || '').trim();
  const encodingAESKey = (site.oauthWecomThirdEncodingAesKey || '').trim();
  if (!suiteId || !token || !encodingAESKey) return null;
  return { suiteId, token, encodingAESKey };
}

// 企业微信后台验证回调 URL：校验签名并解密 echostr 原样返回
export async function GET(req: NextRequest) {
  const site = await getSiteSetting();
  const config = getWecomThirdConfig(site);
  if (!config) return new NextResponse('not configured', { status: 400 });
  const query = req.nextUrl.searchParams;
  const msgSignature = query.get('msg_signature') || '';
  const timestamp = query.get('timestamp') || '';
  const nonce = query.get('nonce') || '';
  const echostr = query.get('echostr') || '';
  if (!msgSignature || !timestamp || !nonce || !echostr) {
    return new NextResponse('invalid params', { status: 400 });
  }
  if (!verifyWecomSignature(config.token, msgSignature, timestamp, nonce, echostr)) {
    return new NextResponse('invalid signature', { status: 403 });
  }
  try {
    const plain = decryptWecomMessage({
      encodingAESKey: config.encodingAESKey,
      receiveId: config.suiteId,
      encrypt: echostr,
    });
    return new NextResponse(plain, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  } catch {
    return new NextResponse('decrypt failed', { status: 400 });
  }
}

// 企业微信推送 suite_ticket 等数据回调
export async function POST(req: NextRequest) {
  const site = await getSiteSetting();
  const config = getWecomThirdConfig(site);
  if (!config) return new NextResponse('not configured', { status: 400 });
  const query = req.nextUrl.searchParams;
  const msgSignature = query.get('msg_signature') || '';
  const timestamp = query.get('timestamp') || '';
  const nonce = query.get('nonce') || '';
  const body = await req.text();
  const encrypt = extractXmlTag(body, 'Encrypt');
  if (!msgSignature || !timestamp || !nonce || !encrypt) {
    return new NextResponse('invalid params', { status: 400 });
  }
  if (!verifyWecomSignature(config.token, msgSignature, timestamp, nonce, encrypt)) {
    return new NextResponse('invalid signature', { status: 403 });
  }
  try {
    const xml = decryptWecomMessage({
      encodingAESKey: config.encodingAESKey,
      receiveId: config.suiteId,
      encrypt,
    });
    const suiteTicket = extractXmlTag(xml, 'SuiteTicket');
    if (suiteTicket) setWecomSuiteTicket(config.suiteId, suiteTicket);
    return new NextResponse('success', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  } catch {
    return new NextResponse('decrypt failed', { status: 400 });
  }
}
