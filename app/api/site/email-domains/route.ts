// app/api/site/email-domains/route.ts — 当前站点允许注册的邮箱域名与生效中的邮箱规则
// 匿名开放原因：只回传注册表单需要展示的公开要求（域名清单与规则开关），不含用户、配置或密钥信息。
import { NextResponse } from 'next/server';
import { getSiteSetting, parseAllowedEmailDomains } from '@/lib/site';

export const runtime = 'nodejs';

export async function GET() {
  const site = await getSiteSetting();
  return NextResponse.json({
    // 空数组表示不限制邮箱域名
    domains: [...parseAllowedEmailDomains(site.allowedEmailDomains)],
    // 仅回传是否启用，具体判定仍在服务端
    rules: {
      qqDigitsOnly: site.qqEmailDigitsOnly === true,
      blockPlusAlias: site.blockEmailPlusAlias === true,
      blockGmailDot: site.blockGmailDotAlias === true,
    },
  });
}
