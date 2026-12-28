// app/banned/page.tsx — 封禁提示与申诉页
// 只对真正受限的访客开放（IP 被封 / 账号被封 / 已持有申诉凭证 / 已通过封禁页验证身份），
// 其余访客一律回首页，避免申诉页变成人人可进的公开页面
import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { APPEAL_COOKIE, findActiveIpBan, getAppealByToken, getRequestIp } from '@/lib/ban';
import { IDENTITY_COOKIE, verifyIdentityToken } from '@/lib/ban-identity';
import { getSiteSetting } from '@/lib/site';
import { isMailChannelEnabled } from '@/lib/notify/inbox';
import { db } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import BannedAppeal from './BannedAppeal';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: '访问受限',
  robots: { index: false, follow: false },
};

export default async function BannedPage({
  searchParams,
}: {
  searchParams: Promise<{ username?: string }>;
}) {
  const headerList = await headers();
  const ip = await getRequestIp({ headers: headerList });
  const ban = ip ? await findActiveIpBan(ip) : null;

  const cookieStore = await cookies();
  const appeal = await getAppealByToken(cookieStore.get(APPEAL_COOKIE)?.value || '');

  const { username = '' } = await searchParams;
  let account: { username: string; reason: string | null } | null = null;
  // 已登录访客优先按会话识别（封禁前打开的页面可能仍持有会话）
  const session = await auth();
  // 被封 IP / 账号无法走正常登录：封禁页专用登录只签发身份 Cookie，用它补上身份
  const identityId = session?.user?.id
    ? null
    : verifyIdentityToken(cookieStore.get(IDENTITY_COOKIE)?.value);
  const viewerId = session?.user?.id || identityId;
  // 当前登录用户：无论是否被封都展示，便于确认申诉会挂在哪个账号上
  let viewer: { username: string; displayName: string; banned: boolean } | null = null;
  if (viewerId) {
    const self = await db.user.findUnique({
      where: { id: viewerId },
      select: { username: true, displayName: true, banReason: true, bannedAt: true },
    });
    if (self) {
      viewer = { username: self.username, displayName: self.displayName, banned: Boolean(self.bannedAt) };
      if (self.bannedAt) account = { username: self.username, reason: self.banReason };
    }
  }
  if (!account && username.trim()) {
    const user = await db.user.findUnique({
      where: { username: username.trim() },
      select: { username: true, banReason: true, bannedAt: true },
    });
    if (user?.bannedAt) account = { username: user.username, reason: user.banReason };
  }

  // 访问限制：IP 未被封、账号未被封、也没有申诉 / 身份凭证的访客不展示申诉页
  if (!ban && !appeal && !identityId && !account) redirect('/');

  // 封禁页登录方式：邮箱 / 短信验证码按站点开关与通道配置决定是否展示
  const site = await getSiteSetting();
  const loginMethods = {
    email: site.enableEmailCode !== false && isMailChannelEnabled(site),
    sms: site.enableSmsCode !== false && Boolean(site.smsEnabled) && site.smsProvider !== 'none',
  };

  return (
    <BannedAppeal
      ip={ip}
      ipBanReason={ban?.reason ?? null}
      ipBanExpiresAt={ban?.expiresAt ? ban.expiresAt.toISOString() : null}
      account={account}
      viewer={viewer}
      initialAppeal={appeal}
      isLoggedIn={Boolean(viewerId)}
      loginMethods={loginMethods}
    />
  );
}
