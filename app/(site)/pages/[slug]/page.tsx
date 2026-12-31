// app/pages/[slug]/page.tsx — 独立页面（Markdown 渲染 + 插件文末块）
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { FileText } from 'lucide-react';
import { db } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { collectSinglePageContentHtml } from '@/lib/plugin/ui';
import { renderMarkdown } from '@/lib/markdown/processor';
import { decodeRouteSlug } from '@/lib/slug';
import { resolveSystemTemplate, type PageTemplateProps } from '@/lib/theme/templates';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import HtmlPageFrame from '@/components/site/HtmlPageFrame';
import CommentSection from '@/components/comment/CommentSection';
import type { CommentPage } from '@/lib/comment/types';
import { getCommentConfig, buildPublicCommentConfig, isCommentsEnabled } from '@/lib/comment/config';
import { loadCommentPage } from '@/lib/comment/query';
import { renderPageWidgets } from '@/lib/widgets/page-widgets';
import { getSiteSetting } from '@/lib/site';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 600;

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteSlug(rawSlug);
  const site = await getSiteSetting();
  try {
    const page = await db.page.findUnique({ where: { slug } });
    if (!page) return { title: '页面不存在' };
    return {
      title: page.title,
      description: page.summary || undefined,
      alternates: { canonical: `/pages/${encodeURIComponent(slug)}` },
      ...socialMeta(site, {
        title: page.title,
        description: page.summary || undefined,
        type: 'article',
      }),
      // 草稿页面不参与搜索引擎索引
      ...(page.status !== 'PUBLISHED' ? { robots: { index: false, follow: false } } : {}),
    };
  } catch {
    return { title: '页面' };
  }
}

export default async function CustomPage({ params }: Props) {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteSlug(rawSlug);

  let page: {
    id: string;
    title: string;
    summary: string | null;
    content: string;
    status: string;
    contentFormat: string;
    allowComment: boolean;
    authorId: string | null;
  } | null = null;
  try {
    page = await db.page.findUnique({
      where: { slug },
      select: {
        id: true,
        title: true,
        summary: true,
        content: true,
        status: true,
        contentFormat: true,
        allowComment: true,
        authorId: true,
      },
    });
  } catch { /* 数据库未就绪 */ }

  if (!page) notFound();
  // 草稿页面：查看全部可预览任意草稿 查看自己只能预览自己创建的 其他人 404
  if (page.status !== 'PUBLISHED') {
    const session = await auth();
    const perms = session?.user?.permissions;
    const canPreview =
      Array.isArray(perms) &&
      (perms.includes('*') ||
        perms.includes('page:view:all') ||
        (perms.includes('page:view:own') && page.authorId === session?.user?.id));
    if (!canPreview) notFound();
  }

  // 页面评论区：首屏只取公开评论（SEO），登录态与私密评论由客户端再次拉取
  const commentConfig = await getCommentConfig();
  const commentsEnabled = await isCommentsEnabled();
  let initialComments: CommentPage = {
    list: [],
    total: 0,
    page: 1,
    pageSize: commentConfig.pageSize,
    totalPages: 1,
    config: buildPublicCommentConfig(commentConfig, null, commentsEnabled),
    viewer: { loggedIn: false, canManage: false },
  };
  if (page.allowComment) {
    try {
      const loaded = await loadCommentPage({ pageId: page.id }, commentConfig, { canManage: false }, 1);
      initialComments = {
        ...loaded,
        config: buildPublicCommentConfig(commentConfig, null, commentsEnabled),
        viewer: { loggedIn: false, canManage: false },
      };
    } catch { /* 评论读取失败不影响页面 */ }
  }

  const commentsNode = page.allowComment && commentsEnabled ? (
    <section className="anim-fade-in mt-12 space-y-6 border-t border-line pt-8">
      <h2 className="text-lg font-semibold">评论</h2>
      <CommentSection pageId={page.id} allowComment initial={initialComments} />
    </section>
  ) : null;

  // HTML 模式：整页交给沙箱 iframe 渲染，脚本可执行、可 fetch 站内接口
  if (page.contentFormat === 'html') {
    // 渲染 <rn-*> 站级组件占位符（文章列表 标签云 友链 说说 相册 搜索 分享 回到顶部）
    const html = await renderPageWidgets(page.content);
    return (
      <>
        <style
          dangerouslySetInnerHTML={{
            __html: '@media (min-width:1280px){[data-site-sidebar]{display:none!important}}',
          }}
        />
        <HtmlPageFrame html={html} />
        {commentsNode}
      </>
    );
  }

  // 插件扩展点：独立页面正文底部追加块
  let contentBlocks: string[] = [];
  try {
    contentBlocks = await collectSinglePageContentHtml();
  } catch { /* 插件系统未就绪 */ }

  // 正文统一走 Markdown 管线，渲染结果同时供默认分支与主题模板复用
  const html = await renderMarkdown(page.content);

  const contentBlocksNode =
    contentBlocks.length > 0 ? (
      <div className="mt-8 space-y-4">
        {contentBlocks.map((block, i) => (
          <div
            key={i}
            className="anim-fade-in"
            style={{ animationDelay: `${0.2 + i * 0.05}s` }}
            dangerouslySetInnerHTML={{ __html: block }}
          />
        ))}
      </div>
    ) : null;

  let Override: Awaited<ReturnType<typeof resolveSystemTemplate<PageTemplateProps>>> = null;
  try {
    Override = await resolveSystemTemplate<PageTemplateProps>('page');
  } catch (err) {
    console.error('[Theme] page 模板加载失败，回退内置模板:', err);
  }

  if (Override) {
    const Template = Override.default;
    return (
      <Template
        page={{
          title: page.title,
          summary: page.summary,
          html,
        }}
        slots={{ contentBlocks: (
          <>
            {contentBlocksNode}
            {commentsNode}
          </>
        ) }}
      />
    );
  }

  return (
    <div className="min-w-0 max-w-3xl mx-auto xl:mx-0">
      <header className="anim-fade-in-up">
        <h1 className="text-3xl font-bold inline-flex items-center gap-3">
          <FileText className="w-7 h-7 text-primary" />
          {page.title}
        </h1>
        {page.summary && <p className="mt-2 text-fg-muted text-sm">{page.summary}</p>}
        <hr className="mt-6 border-line" />
      </header>

      <MarkdownRenderer
        html={html}
        className="mt-8"
        // 与文章正文一致，保留统一管线（Expressive Code 高亮等）
      />

      {/* 插件扩展点：injectSinglePageContent 文末追加块 */}
      {contentBlocksNode}

      {/* 页面评论区 */}
      {commentsNode}
    </div>
  );
}
