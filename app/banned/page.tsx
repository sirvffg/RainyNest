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
  searchParams: Promise<{ username?: string; token?: string }>;
}) {
  const headerList = await headers();
  const ip = await getRequestIp({ headers: headerList });
  const ban = ip ? await findActiveIpBan(ip) : null;

  const { username = '', token: tokenParam = '' } = await searchParams;
  const queryToken = /^[0-9a-fA-F-]{36}$/.test(tokenParam.trim()) ? tokenParam.trim() : '';

  const cookieStore = await cookies();
  // 直接用申诉编号打开时优先用编号，便于换设备查看进度
  const appeal = await getAppealByToken(
    queryToken || cookieStore.get(APPEAL_COOKIE)?.value || ''
  );

  let account: { username: string; reason: string | null; expiresAt: string | null } | null = null;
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
      select: { username: true, displayName: true, banReason: true, bannedAt: true, banExpiresAt: true },
    });
    if (self) {
      // 临时封禁到期后不再算封禁中
      const activeBan = Boolean(self.bannedAt && (!self.banExpiresAt || self.banExpiresAt > new Date()));
      viewer = { username: self.username, displayName: self.displayName, banned: activeBan };
      if (activeBan) {
        account = {
          username: self.username,
          reason: self.banReason,
          expiresAt: self.banExpiresAt ? self.banExpiresAt.toISOString() : null,
        };
      }
    }
  }
  if (!account && username.trim()) {
    const user = await db.user.findUnique({
      where: { username: username.trim() },
      select: { username: true, banReason: true, bannedAt: true, banExpiresAt: true },
    });
    if (user?.bannedAt && (!user.banExpiresAt || user.banExpiresAt > new Date())) {
      account = {
        username: user.username,
        reason: user.banReason,
        expiresAt: user.banExpiresAt ? user.banExpiresAt.toISOString() : null,
      };
    }
  }

  // 访问限制：IP 未被封、账号未被封、也没有申诉 / 身份凭证 / 查询编号的访客不展示申诉页
  if (!ban && !appeal && !identityId && !account && !queryToken) redirect('/');

  // 以前申诉过、现在又被封禁：旧申诉已处理完成，不再停留在旧留言页，回到新的申诉表单
  const banActive = Boolean(ban) || Boolean(account);
  const staleAppeal =
    appeal && banActive && appeal.status !== 'PENDING'
      ? { token: appeal.token, status: appeal.status }
      : null;
  const currentAppeal = staleAppeal ? null : appeal;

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
      ipBanned={Boolean(ban)}
      account={account}
      accountBanned={Boolean(account)}
      viewer={viewer}
      initialAppeal={currentAppeal}
      staleAppeal={staleAppeal}
      queryToken={staleAppeal ? '' : queryToken}
      contactEmail={site.email || null}
      isLoggedIn={Boolean(viewerId)}
      loginMethods={loginMethods}
    />
  );
}
