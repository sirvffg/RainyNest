// app/(site)/links/page.tsx — 友链墙（按分组展示 + 访客申请入口 + 友链留言区，可被主题 templates/links.tsx 覆盖）
import { Link2 } from 'lucide-react';
import { db } from '@/lib/prisma';
import LinkCard, { type LinkCardData } from '@/components/link/LinkCard';
import LinkApplyForm, {
  DEFAULT_APPLY_FIELDS,
  type ApplyContactVerify,
  type ApplyFieldMode,
  type LinkApplyFields,
} from '@/components/link/LinkApplyForm';
import CommentSection from '@/components/comment/CommentSection';
import { resolveSystemTemplate, type LinksTemplateProps } from '@/lib/theme/templates';
import { getSiteSetting } from '@/lib/site';
import { auth } from '@/lib/auth';
import { getCommentConfig, buildPublicCommentConfig, isCommentsEnabled } from '@/lib/comment/config';
import { loadCommentPage } from '@/lib/comment/query';
import type { CommentPage } from '@/lib/comment/types';
import { COMMENT_TARGETS } from '@/lib/comment/targets';
import { resolveContactVerify, requiresContactVerification } from '@/lib/link/application';

export const revalidate = 300;

interface LinkGroupSection {
  id: string | null;
  name: string;
  links: LinkCardData[];
}

export default async function LinksPage() {
  let links: LinkCardData[] = [];
  let sections: LinkGroupSection[] = [];
  let applicationEnabled = false;
  let commentsEnabled = true;
  let pageTitle = '链接';
  let applyFields: LinkApplyFields = DEFAULT_APPLY_FIELDS;
  let contactVerify: ApplyContactVerify = 'none';
  let requireLogin = false;
  let requireContact = false;
  let viewer: { email: string; phone: string; emailVerified: boolean; phoneVerified: boolean } | null = null;

  const pickMode = (value: string): ApplyFieldMode =>
    value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional';

  try {
    const [groups, rows, site] = await Promise.all([
      db.linkGroup.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
      db.link.findMany({
        where: { status: 'PUBLISHED' },
        // 精选友链排在最前 其余按自定义顺序
        orderBy: [{ featured: 'desc' }, { order: 'asc' }],
      }),
      getSiteSetting(),
    ]);
    applicationEnabled = site.linkApplicationEnabled && site.linkSelfSubmissionEnabled;
    commentsEnabled = site.linkCommentsEnabled;
    applyFields = {
      // 站点地址固定必填
      url: 'required',
      backlink: pickMode(site.linkApplyBacklinkField),
      logo: pickMode(site.linkApplyLogoField),
      email: pickMode(site.linkApplyEmailField),
      phone: pickMode(site.linkApplyPhoneField),
      description: pickMode(site.linkApplyDescriptionField),
      feed: pickMode(site.linkApplyFeedField),
    };
    contactVerify = resolveContactVerify(site);
    pageTitle = site.linkPageTitle || '链接';
    requireLogin = site.linkApplyRequireLogin;
    requireContact = requiresContactVerification(site);
    // 登录用户申请时直接带出账号邮箱 / 手机号，已验证过的联系方式免验证码（未验证的才需要验证）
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
    links = rows;
    const known = new Set(groups.map((group) => group.id));
    sections = groups
      .map((group) => ({
        id: group.id,
        name: group.name,
        links: rows.filter((link) => link.groupId === group.id),
      }))
      .filter((section) => section.links.length > 0);
    const ungrouped = rows.filter((link) => !link.groupId || !known.has(link.groupId));
    if (ungrouped.length > 0) {
      sections.push({ id: null, name: '未分组', links: ungrouped });
    }
  } catch {
    /* 数据库未就绪 */
  }

  // 友链留言区：挂在 links 这个评论挂载点上，首屏带上公开评论（SEO）
  let commentsNode: React.ReactNode = null;
  const globalCommentsEnabled = await isCommentsEnabled();
  if (commentsEnabled && globalCommentsEnabled) {
    const commentConfig = await getCommentConfig();
    let initialComments: CommentPage;
    try {
      const loaded = await loadCommentPage({ targetKey: 'links' }, commentConfig, { canManage: false }, 1);
      initialComments = {
        ...loaded,
        config: buildPublicCommentConfig(commentConfig, null, globalCommentsEnabled),
        viewer: { loggedIn: false, canManage: false },
      };
    } catch {
      initialComments = {
        list: [],
        total: 0,
        page: 1,
        pageSize: commentConfig.pageSize,
        totalPages: 1,
        config: buildPublicCommentConfig(commentConfig, null, globalCommentsEnabled),
        viewer: { loggedIn: false, canManage: false },
      };
    }

    commentsNode = (
      <section className="mt-14 border-t border-line pt-8 anim-fade-in-up">
        <h2 className="mb-4 text-lg font-semibold">{COMMENT_TARGETS.links.label}留言</h2>
        <CommentSection targetKey="links" allowComment initial={initialComments} />
      </section>
    );
  }

  const gridClass =
    'mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 stagger';
  const listNode =
    links.length === 0 ? (
      <div className="mt-10 rounded-lg border border-dashed border-line p-12 text-center text-fg-muted anim-fade-in">
        还没有友链
      </div>
    ) : (
      <div className="mt-10 space-y-10">
        {sections.map((section) => (
          <section key={section.id ?? 'ungrouped'} id={section.id ?? 'ungrouped'}>
            <h2 className="flex items-center gap-2 text-lg font-semibold anim-fade-in-up">
              {section.name}
              <span className="text-xs font-normal text-fg-muted">{section.links.length}</span>
            </h2>
            <div className={gridClass}>
              {section.links.map((link) => (
                <LinkCard key={link.id} link={link} />
              ))}
            </div>
          </section>
        ))}
      </div>
    );

  let Override: Awaited<ReturnType<typeof resolveSystemTemplate<LinksTemplateProps>>> = null;
  try {
    Override = await resolveSystemTemplate<LinksTemplateProps>('links');
  } catch (err) {
    console.error('[Theme] links 模板加载失败，回退内置模板:', err);
  }

  if (Override) {
    const Template = Override.default;
    return (
      <>
        <Template
          links={links}
          groups={sections}
          applicationEnabled={applicationEnabled}
          slots={{ list: listNode }}
        />
        <LinkApplyForm
          enabled={applicationEnabled}
          fields={applyFields}
          verify={contactVerify}
          requireLogin={requireLogin}
          requireContact={requireContact}
          viewer={viewer}
        />
        {commentsNode}
      </>
    );
  }

  return (
    <div>
      <header className="anim-fade-in-up">
        <h1 className="text-3xl font-bold inline-flex items-center gap-3">
          <Link2 className="w-7 h-7 text-primary" />
          {pageTitle}
        </h1>
        <p className="mt-2 text-fg-muted text-sm">
          共 {links.length} 个站点{sections.length > 1 ? ` · ${sections.length} 个分组` : ''}
        </p>
      </header>

      {listNode}
      <LinkApplyForm
        enabled={applicationEnabled}
        fields={applyFields}
        verify={contactVerify}
        requireLogin={requireLogin}
        requireContact={requireContact}
        viewer={viewer}
      />
      {commentsNode}
    </div>
  );
}
