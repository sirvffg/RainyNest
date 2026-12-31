// app/blog/[slug]/page.tsx — 文章详情（数据 + 插槽组装 + JSON-LD + Metadata）
// 页面模板可被主题覆盖（scripts/themes/<slug>/templates/post-detail.tsx）
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';
import { firstWins } from '@/lib/plugin/engine';
import { collectPostContentHtml, getCommentWidgetHtml, collectCommentFields, getCommentEditorComponent, getCommentContentRenderer, renderPluginComponentHtml } from '@/lib/plugin/ui';
import type { CommentContentProps } from '@/lib/plugin/ui';
import { renderMarkdown } from '@/lib/markdown/processor';
import { estimateReadingStats } from '@/lib/markdown/reading-time';
import { getRelatedPosts, type RelatedPostItem } from '@/lib/post/related';
import RelatedPosts from '@/components/site/blog/RelatedPosts';
import { decodeRouteSlug } from '@/lib/slug';
import { resolveSystemTemplate, type PostDetailTemplateProps, type PostDetailTemplate as PostDetailTemplateComp } from '@/lib/theme/templates';
import PostDetailTemplate from '@/components/site/blog/PostDetailTemplate';
import TableOfContents from '@/components/post/TableOfContents';
import CommentSection from '@/components/comment/CommentSection';
import type { CommentView, CommentPage } from '@/lib/comment/types';
import { getCommentConfig, buildPublicCommentConfig } from '@/lib/comment/config';
import { loadCommentPage } from '@/lib/comment/query';
import JsonLd from '@/components/seo/JsonLd';
import { publisherJsonLd } from '@/lib/seo/jsonld';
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
    const post = await db.post.findUnique({
      where: { slug },
      include: { author: { select: { displayName: true } } },
    });
    if (!post) return { title: '文章不存在' };
    const date = post.publishedAt || post.createdAt;

    // 基础 metadata 作为插件 onGenerateMetadata 扩展点的输入
    const metadata: Record<string, unknown> = {
      title: post.title,
      description: post.summary || undefined,
      alternates: { canonical: `/blog/${encodeURIComponent(post.slug)}` },
      ...socialMeta(site, {
        title: post.title,
        description: post.summary || undefined,
        image: post.coverImage,
        type: 'article',
        openGraphExtra: {
          publishedTime: date.toISOString(),
          authors: [post.author.displayName],
        },
      }),
    };
    try {
      const patch = await firstWins('onGenerateMetadata', {
        metadata,
        post: {
          id: post.id,
          slug: post.slug,
          title: post.title,
          summary: post.summary,
          coverImage: post.coverImage,
          publishedAt: date.toISOString(),
        },
      });
      if (patch && typeof patch === 'object') Object.assign(metadata, patch);
    } catch { /* 插件系统未就绪 */ }

    return metadata as Metadata;
  } catch {
    return { title: '文章' };
  }
}

// 插件评论内容渲染：逐条预渲染为 HTML 挂到节点上，单条失败只回退该条原内容
async function attachCommentContentHtml(
  nodes: CommentView[],
  renderer: NonNullable<Awaited<ReturnType<typeof getCommentContentRenderer>>>
): Promise<void> {
  const flat: CommentView[] = [];
  const walk = (list: CommentView[]) => {
    for (const node of list) {
      flat.push(node);
      walk(node.replies);
    }
  };
  walk(nodes);

  await Promise.all(
    flat.map(async (node) => {
      try {
        const html = await renderPluginComponentHtml(renderer, {
          comment: node as unknown as CommentContentProps['comment'],
        });
        if (html) node.contentHtml = html;
      } catch (err) {
        console.error(`[Plugin] commentListItemContentReplace 渲染评论 ${node.id} 失败，回退原内容:`, err);
      }
    })
  );
}

export default async function BlogPostPage({ params }: Props) {
  const { slug: rawSlug } = await params;
  const slug = decodeRouteSlug(rawSlug);

  const postInclude = {
    author: { select: { displayName: true } },
    category: { select: { name: true, slug: true } },
    tags: { include: { tag: { select: { name: true, slug: true } } } },
  } satisfies Prisma.PostInclude;

  let post: Prisma.PostGetPayload<{ include: typeof postInclude }> | null = null;
  try {
    post = await db.post.findUnique({
      where: { slug },
      include: postInclude,
    });
  } catch { /* 数据库未就绪 */ }

  if (!post || post.status !== 'PUBLISHED') notFound();

  const site = await getSiteSetting();
  // 服务端 unified 管线渲染（插件预处理 + Expressive Code 异步高亮）
  const html = await renderMarkdown(post.content);
  const reading = estimateReadingStats(post.content);
  // 相关文章：宿主统一推荐，查询失败不影响正文渲染
  let related: RelatedPostItem[] = [];
  try {
    related = await getRelatedPosts(post.slug, 5);
  } catch { /* 推荐失败忽略 */ }
  const date = post.publishedAt || post.createdAt;

  // 评论区：首屏只取公开评论（SEO），登录态与私密评论由客户端再次拉取
  const commentConfig = await getCommentConfig();
  let initialComments: CommentPage;
  try {
    const loaded = await loadCommentPage({ postId: post.id }, commentConfig, { canManage: false }, 1);
    initialComments = {
      ...loaded,
      config: buildPublicCommentConfig(commentConfig, null, site.commentsEnabled !== false),
      viewer: { loggedIn: false, canManage: false },
    };
  } catch {
    initialComments = {
      list: [],
      total: 0,
      page: 1,
      pageSize: commentConfig.pageSize,
      totalPages: 1,
      config: buildPublicCommentConfig(commentConfig, null, site.commentsEnabled !== false),
      viewer: { loggedIn: false, canManage: false },
    };
  }

  // 插件扩展点：文末追加块 + 第三方评论替换 + 评论表单字段 + 评论编辑器/内容渲染替换
  let postContentBlocks: string[] = [];
  let commentWidgetHtml: string | null = null;
  let commentFields: Awaited<ReturnType<typeof collectCommentFields>> = [];
  let commentEditor: Awaited<ReturnType<typeof getCommentEditorComponent>> = null;
  let commentContentRenderer: Awaited<ReturnType<typeof getCommentContentRenderer>> = null;
  try {
    [postContentBlocks, commentWidgetHtml, commentFields, commentEditor, commentContentRenderer] =
      await Promise.all([
        collectPostContentHtml(),
        getCommentWidgetHtml(),
        collectCommentFields(),
        getCommentEditorComponent(),
        getCommentContentRenderer(),
      ]);
  } catch { /* 插件系统未就绪 */ }

  // 插件评论编辑器：服务端预渲染为 HTML，渲染抛错时回退内置 CommentForm（不整页 500）
  let commentEditorHtml: string | null = null;
  if (commentEditor) {
    try {
      commentEditorHtml = await renderPluginComponentHtml(commentEditor, {
        postId: post.id,
        fields: commentFields,
      });
    } catch (err) {
      console.error('[Plugin] commentEditorReplace 渲染失败，回退内置评论表单:', err);
    }
  }

  // 插件评论内容渲染：为每条评论（含回复）预渲染 HTML
  if (commentContentRenderer && initialComments.list.length > 0) {
    await attachCommentContentHtml(initialComments.list, commentContentRenderer);
  }

  // JSON-LD（BlogPosting + 面包屑）
  const baseUrl = site.url.replace(/\/+$/, '');
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description: post.summary,
      datePublished: date.toISOString(),
      author: { '@type': 'Person', name: post.author.displayName },
      publisher: publisherJsonLd(site),
      image: post.coverImage || undefined,
      url: `${baseUrl}/blog/${encodeURIComponent(post.slug)}`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: baseUrl },
        { '@type': 'ListItem', position: 2, name: '文章', item: `${baseUrl}/blog` },
        { '@type': 'ListItem', position: 3, name: post.title },
      ],
    },
  ];

  // 主题覆盖优先，回退内置模板；覆盖模板编译失败也回退
  let Template: PostDetailTemplateComp = PostDetailTemplate;
  try {
    const override = await resolveSystemTemplate<PostDetailTemplateProps>('post');
    if (override) Template = override.default;
  } catch (err) {
    console.error('[Theme] post-detail 主题模板加载失败，回退内置模板:', err);
  }

  // 插槽：交互区块由系统渲染，主题模板只决定摆放位置
  const props: PostDetailTemplateProps = {
    post: {
      slug: post.slug,
      title: post.title,
      author: post.author.displayName,
      date,
      views: post.views,
      readingMinutes: reading.minutes,
      wordCount: reading.words,
      category: post.category,
      tags: post.tags.map(({ tag }) => ({ name: tag.name, slug: tag.slug })),
      coverImage: post.coverImage,
      allowComment: post.allowComment,
    },
    html,
    commentsCount: initialComments.total,
    slots: {
      tocMobile: <TableOfContents html={html} variant="mobile" />,
      tocDesktop: <TableOfContents html={html} variant="desktop" />,
      comments: !site.commentsEnabled ? null : commentWidgetHtml ? (
        <div className="anim-fade-in" dangerouslySetInnerHTML={{ __html: commentWidgetHtml }} />
      ) : (
        <div className="space-y-6">
          {post.allowComment && commentEditorHtml !== null && (
            <div className="anim-fade-in" dangerouslySetInnerHTML={{ __html: commentEditorHtml }} />
          )}
          <CommentSection
            postId={post.id}
            allowComment={post.allowComment}
            fields={commentFields}
            initial={initialComments}
            showForm={commentEditorHtml === null}
          />
        </div>
      ),
      contentBlocks: (
        <>
          {postContentBlocks.length > 0 && (
            <div className="mt-8 space-y-4">
              {postContentBlocks.map((block, i) => (
                <div
                  key={i}
                  className="anim-fade-in"
                  style={{ animationDelay: `${0.2 + i * 0.05}s` }}
                  dangerouslySetInnerHTML={{ __html: block }}
                />
              ))}
            </div>
          )}
        </>
      ),
      related: related.length > 0 ? <RelatedPosts items={related} /> : null,
    },
  };

  return (
    <>
      <JsonLd data={jsonLd} />
      <Template {...props} />
    </>
  );
}
