// app/api/links/apply-config/route.ts — 友链申请表单配置（公开匿名）
// 匿名开放原因：访客在页面小组件里点「填写申请」时，需要先知道哪些字段必填、
// 是否需要联系方式验证、是否需要登录，才能渲染统一申请表单；
// 接口只返回站点公开的申请规则与当前登录者自己的联系方式，不暴露其他数据。
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import type { ApplyContactVerify, ApplyFieldMode } from '@/components/link/LinkApplyForm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function pickMode(value: string): ApplyFieldMode {
  return value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional';
}

export async function GET() {
  const site = await getSiteSetting();
  const verify: ApplyContactVerify =
    site.linkApplyContactVerify === 'sms'
      ? 'sms'
      : site.linkApplyContactVerify === 'email'
        ? 'email'
        : 'none';

  let viewer: { email: string; phone: string } | null = null;
  const session = await auth();
  if (session?.user?.id) {
    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, phone: true },
    });
    viewer = { email: user?.email ?? '', phone: user?.phone ?? '' };
  }

  return NextResponse.json({
    enabled: site.linkApplicationEnabled && site.linkSelfSubmissionEnabled,
    fields: {
      logo: pickMode(site.linkApplyLogoField),
      email: pickMode(site.linkApplyEmailField),
      phone: pickMode(site.linkApplyPhoneField),
      description: pickMode(site.linkApplyDescriptionField),
      feed: pickMode(site.linkApplyFeedField),
    },
    verify,
    requireLogin: site.linkApplyRequireLogin,
    viewer,
  });
}
