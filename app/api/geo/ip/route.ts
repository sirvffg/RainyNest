// app/api/geo/ip/route.ts — 系统统一的 IP 归属地查询接口（本地 ip2region 库）
// 只读接口，但会暴露访客来源地，因此要求已登录的后台用户，不对匿名开放。
import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { lookupIp } from '@/lib/geo/ip';

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (!session?.user) {
    return NextResponse.json({ error: '未登录' }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;

  // 批量：?ips=1.2.3.4,5.6.7.8（登录设备等列表一次查完，避免逐个请求）
  const ipsParam = sp.get('ips');
  if (ipsParam) {
    const ips = ipsParam
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 50);
    const list = await Promise.all(ips.map((ip) => lookupIp(ip)));
    return NextResponse.json({ list });
  }

  const ip = sp.get('ip')?.trim() || '';
  if (!ip) return NextResponse.json({ error: '缺少 ip 参数' }, { status: 400 });

  const result = await lookupIp(ip);
  return NextResponse.json(result);
}
