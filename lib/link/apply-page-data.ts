// lib/link/apply-page-data.ts — 友链申请数据加载（站点设置 / 申请字段 / 条款 / 登录用户 / 本站详情）
import 'server-only';
import { db } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { getSiteOwnerContact } from '@/lib/notify';
import {
  renderApplyTerms,
  resolveContactVerify,
  requiresContactVerification,
} from '@/lib/link/application';
import type { ApplyContactVerify, ApplyFieldMode, LinkApplyFields } from '@/components/link/LinkApplyForm';
import type { LinkSiteGuideInfo } from '@/components/link/LinkSiteGuide';

export interface LinkApplyPageData {
  enabled: boolean;
  /** 申请入口展示方式：page 单独申请页 | modal 按钮弹窗 */
  mode: 'page' | 'modal';
  fields: LinkApplyFields;
  verify: ApplyContactVerify;
  requireLogin: boolean;
  requireContact: boolean;
  terms: string | null;
  viewer: { email: string; phone: string; emailVerified: boolean; phoneVerified: boolean } | null;
  site: LinkSiteGuideInfo;
}

const pickMode = (value: string): ApplyFieldMode =>
  value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional';

export async function loadLinkApplyPageData(): Promise<LinkApplyPageData> {
  const data: LinkApplyPageData = {
    enabled: false,
    mode: 'page',
    fields: {
      url: 'required',
      backlink: 'optional',
      logo: 'optional',
      email: 'optional',
      phone: 'hidden',
      description: 'optional',
      feed: 'hidden',
    },
    verify: 'none',
    requireLogin: false,
    requireContact: false,
    terms: null,
    viewer: null,
    site: { name: '', url: '', icon: '', description: '', email: '', rss: '' },
  };

  try {
    const site = await getSiteSetting();
    data.enabled = site.linkApplicationEnabled && site.linkSelfSubmissionEnabled;
    data.mode = site.linkApplyMode === 'modal' ? 'modal' : 'page';
    data.fields = {
      // 站点地址固定必填
      url: 'required',
      backlink: pickMode(site.linkApplyBacklinkField),
      logo: pickMode(site.linkApplyLogoField),
      email: pickMode(site.linkApplyEmailField),
      phone: pickMode(site.linkApplyPhoneField),
      description: pickMode(site.linkApplyDescriptionField),
      feed: pickMode(site.linkApplyFeedField),
    };
    data.verify = resolveContactVerify(site);
    data.requireLogin = site.linkApplyRequireLogin;
    data.requireContact = requiresContactVerification(site);
    // 申请条款：后台开启且填写了内容时渲染（支持变量 / Markdown / HTML）
    data.terms = await renderApplyTerms(site);

    // 本站详情：全部取系统现有站点设置，图标 / 地址统一成对外绝对地址
    const base = (site.url || '').replace(/\/+$/, '');
    const owner = await getSiteOwnerContact().catch(() => null);
    const rawIcon = (site.favicon || site.logo || '').trim();
    let iconPath = '';
    if (rawIcon) {
      if (rawIcon.startsWith('data:') || /^\/uploads\/favicon\./i.test(rawIcon)) iconPath = '/favicon.webp';
      else if (/^\/uploads\/logo\./i.test(rawIcon)) iconPath = '/logo.webp';
      else iconPath = rawIcon;
    }
    const abs = (p: string) =>
      !p ? '' : /^https?:\/\//i.test(p) ? p : `${base}${p.startsWith('/') ? '' : '/'}${p}`;
    data.site = {
      name: site.title || '',
      url: base,
      icon: abs(iconPath),
      description: site.description || '',
      email: owner?.email || site.email || '',
      rss: base ? `${base}/rss.xml` : '',
    };

    // 登录用户申请时直接带出账号邮箱 / 手机号，已验证过的联系方式免验证码
    const session = await auth();
    if (session?.user?.id) {
      const user = await db.user.findUnique({
        where: { id: session.user.id },
        select: { email: true, phone: true, emailVerified: true, phoneVerified: true },
      });
      data.viewer = {
        email: user?.email ?? '',
        phone: user?.phone ?? '',
        emailVerified: Boolean(user?.emailVerified),
        phoneVerified: Boolean(user?.phoneVerified),
      };
    }
  } catch {
    /* 数据库未就绪 */
  }

  return data;
}
