// app/api/links/apply-config/route.ts — 友链申请表单配置（公开匿名）
// 匿名开放原因：访客在页面小组件里点「填写申请」时，需要先知道哪些字段必填、
// 是否需要联系方式验证、是否需要登录，才能渲染统一申请表单；
// 接口只返回站点公开的申请规则与当前登录者自己的联系方式，不暴露其他数据。
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import type { ApplyContactVerify, ApplyFieldMode } from '@/components/link/LinkApplyForm';
import { renderApplyTerms, resolveContactVerify, requiresContactVerification } from '@/lib/link/application';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function pickMode(value: string): ApplyFieldMode {
  return value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional';
}

export async function GET() {
  const site = await getSiteSetting();
  const verify: ApplyContactVerify = resolveContactVerify(site);
  // 条款原文：开关开启且填写了内容才算启用，渲染时替换变量并转成 HTML
  const terms = await renderApplyTerms(site);

  let viewer: {
    email: string;
    phone: string;
    emailVerified: boolean;
    phoneVerified: boolean;
  } | null = null;
  const session = await auth();
  if (session?.user?.id) {
    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, phone: true, emailVerified: true, phoneVerified: true },
    });
    viewer = {
      email: user?.email ?? '',
      phone: user?.phone ?? '',
      emailVerified: Boolean(user?.emailVerified),
      phoneVerified: Boolean(user?.phoneVerified),
    };
  }

  return NextResponse.json({
    enabled: site.linkApplicationEnabled && site.linkSelfSubmissionEnabled,
    fields: {
      // 站点地址固定必填
      url: 'required',
      backlink: pickMode(site.linkApplyBacklinkField),
      logo: pickMode(site.linkApplyLogoField),
      email: pickMode(site.linkApplyEmailField),
      phone: pickMode(site.linkApplyPhoneField),
      description: pickMode(site.linkApplyDescriptionField),
      feed: pickMode(site.linkApplyFeedField),
    },
    verify,
    requireLogin: site.linkApplyRequireLogin,
    requireContact: requiresContactVerification(site),
    // 申请条款：开关开启且填写了内容时前台先覆盖展示条款，同意后才显示表单（已渲染为 HTML）
    terms,
    viewer,
  });
}
