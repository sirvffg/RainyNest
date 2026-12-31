// app/(site)/links/page.tsx — 友链墙（列表 ⇄ 申请 同页双视图，可被主题 templates/links.tsx 覆盖）
import type { Metadata } from 'next';
import { Link2 } from 'lucide-react';
import { db } from '@/lib/prisma';
import LinkCard, { type LinkCardData } from '@/components/link/LinkCard';
import CommentSection from '@/components/comment/CommentSection';
import LinkApplyForm from '@/components/link/LinkApplyForm';
import LinkSiteGuide from '@/components/link/LinkSiteGuide';
import LinksViews from '@/components/link/LinksViews';
import { resolveSystemTemplate, type LinksTemplateProps } from '@/lib/theme/templates';
import { getSiteSetting } from '@/lib/site';
import { loadLinkApplyPageData } from '@/lib/link/apply-page-data';
import { getCommentConfig, buildPublicCommentConfig, isCommentsEnabled } from '@/lib/comment/config';
import { loadCommentPage } from '@/lib/comment/query';
import type { CommentPage } from '@/lib/comment/types';
import { COMMENT_TARGETS } from '@/lib/comment/targets';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 300;

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteSetting();
  return {
    alternates: { canonical: '/links' },
    ...socialMeta(site, { title: site.title || 'RainyNest', description: site.description || undefined }),
  };
}

interface LinkGroupSection {
  id: string | null;
  name: string;
  links: LinkCardData[];
}

export default async function LinksPage() {
  let links: LinkCardData[] = [];
  let sections: LinkGroupSection[] = [];
  let commentsEnabled = true;
  let pageTitle = '链接';
  let pageSubtitle = '';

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
    commentsEnabled = site.linkCommentsEnabled;
    pageTitle = site.linkPageTitle || '链接';
    pageSubtitle = site.linkPageSubtitle;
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

  // 申请配置：字段 / 条款 / 登录用户 / 本站详情
  const applyData = await loadLinkApplyPageData();
  const applicationEnabled = applyData.enabled;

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

  // 弹窗模式下的申请表单：站点原生表单（条款改由「申请要求」弹窗展示 表单内不再重复拦截）
  const applyForm = (
    <LinkApplyForm
      enabled={applyData.enabled}
      fields={applyData.fields}
      verify={applyData.verify}
      requireLogin={applyData.requireLogin}
      requireContact={applyData.requireContact}
      viewer={applyData.viewer}
      terms={null}
      embedded
    />
  );

  // 页面模式下的申请视图：本站详情 + 站点原生表单（条款同意拦截照旧）
  const applyView = (
    <>
      <LinkSiteGuide site={applyData.site} />
      <LinkApplyForm
        enabled={applyData.enabled}
        fields={applyData.fields}
        verify={applyData.verify}
        requireLogin={applyData.requireLogin}
        requireContact={applyData.requireContact}
        viewer={applyData.viewer}
        terms={applyData.terms}
      />
    </>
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
      <LinksViews
        enabled={applicationEnabled}
        mode={applyData.mode}
        terms={applyData.terms}
        siteInfo={applyData.site}
        applyForm={applyForm}
        applyView={applyView}
        listView={
          <>
            <Template
              links={links}
              groups={sections}
              applicationEnabled={applicationEnabled}
              slots={{ list: listNode }}
            />
            {commentsNode}
          </>
        }
      />
    );
  }

  return (
    <LinksViews
      enabled={applicationEnabled}
      mode={applyData.mode}
      terms={applyData.terms}
      siteInfo={applyData.site}
      applyForm={applyForm}
      applyView={applyView}
      header={
        <div>
          <h1 className="text-3xl font-bold inline-flex items-center gap-3">
            <Link2 className="w-7 h-7 text-primary" />
            {pageTitle}
          </h1>
          {pageSubtitle && (
            <p className="mt-2 text-fg-muted text-sm">{pageSubtitle}</p>
          )}
        </div>
      }
      listView={
        <>
          {listNode}
          {commentsNode}
        </>
      }
    />
  );
}
