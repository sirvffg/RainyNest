// app/(site)/moments/[id]/page.tsx — 说说详情（图片预览 + 上一篇/下一篇）
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft, ArrowRight, CloudRain, User } from 'lucide-react';
import { db } from '@/lib/prisma';
import { resolveUserAvatar } from '@/lib/avatar';
import PhotoLightbox from '@/components/gallery/PhotoLightbox';
import MarkdownRenderer from '@/components/markdown/MarkdownRenderer';
import SiteOwnerBadge from '@/components/shared/SiteOwnerBadge';
import {
  resolveSystemTemplate,
  type MomentTemplateProps,
  type TemplateMoment,
} from '@/lib/theme/templates';
import { getSiteSetting } from '@/lib/site';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 600;

interface Props {
  params: Promise<{ id: string }>;
}

function parseImages(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const site = await getSiteSetting();
  try {
    const moment = await db.moment.findUnique({ where: { id } });
    if (!moment) return { title: '说说不存在' };
    return {
      title: moment.content.slice(0, 50),
      description: moment.content.slice(0, 120),
      alternates: { canonical: `/moments/${encodeURIComponent(id)}` },
      ...socialMeta(site, {
        title: moment.content.slice(0, 50),
        description: moment.content.slice(0, 120),
        type: 'article',
      }),
    };
  } catch {
    return { title: '说说' };
  }
}

export default async function MomentDetailPage({ params }: Props) {
  const { id } = await params;

  let moment: {
    id: string;
    content: string;
    images: string | null;
    createdAt: Date;
    status: string;
    user: { id: string; displayName: string; avatar: string | null; siteOwner: boolean };
  } | null = null;
  try {
    moment = await db.moment.findUnique({
      where: { id },
      include: { user: { select: { id: true, displayName: true, avatar: true, siteOwner: true } } },
    });
  } catch { /* 数据库未就绪 */ }

  if (!moment || moment.status !== 'PUBLISHED') notFound();
  // 没配置头像的作者回退使用已绑定第三方账号的头像
  moment.user.avatar = await resolveUserAvatar(moment.user.id, moment.user.avatar);

  // 上一篇 / 下一篇（同状态内按创建时间）
  let prev: { id: string; content: string } | null = null;
  let next: { id: string; content: string } | null = null;
  try {
    [prev, next] = await Promise.all([
      db.moment.findFirst({
        where: { status: 'PUBLISHED', createdAt: { lt: moment.createdAt } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, content: true },
      }),
      db.moment.findFirst({
        where: { status: 'PUBLISHED', createdAt: { gt: moment.createdAt } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, content: true },
      }),
    ]);
  } catch { /* 忽略 */ }

  const images = parseImages(moment.images);

  // 图片灯箱提取为变量，默认分支与主题模板共用
  const lightboxNode =
    images.length > 0 ? (
      <PhotoLightbox photos={images.map((url) => ({ url }))} className="mt-4" />
    ) : null;

  let Override: Awaited<ReturnType<typeof resolveSystemTemplate<MomentTemplateProps>>> = null;
  try {
    Override = await resolveSystemTemplate<MomentTemplateProps>('moment');
  } catch (err) {
    console.error('[Theme] moment 模板加载失败，回退内置模板:', err);
  }

  if (Override) {
    const Template = Override.default;
    const templateMoment: TemplateMoment = {
      id: moment.id,
      content: moment.content,
      images,
      createdAt: moment.createdAt,
      user: moment.user,
    };
    return (
      <Template
        moment={templateMoment}
        prev={prev}
        next={next}
        slots={{ lightbox: lightboxNode }}
      />
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <Link
        href="/moments"
        className="inline-flex items-center gap-1 text-sm text-fg-muted transition-all duration-200 hover:text-primary active:scale-95"
      >
        <ArrowLeft className="w-4 h-4" />
        返回说说列表
      </Link>

      <article className="mt-4 anim-fade-in-up rounded-lg border border-line bg-bg p-5 md:p-6">
        {/* 作者 */}
        <div className="flex items-center gap-3">
          {moment.user.avatar ? (
            <img
              src={moment.user.avatar}
              alt={moment.user.displayName}
              loading="lazy"
              className="w-10 h-10 rounded-full object-cover"
            />
          ) : (
            <span className="flex items-center justify-center w-10 h-10 rounded-full bg-bg-secondary text-fg-muted">
              <User className="w-4 h-4" />
            </span>
          )}
          <div className="min-w-0">
            <p className="flex items-center gap-1 text-sm font-semibold leading-tight">
              {moment.user.displayName}
              {moment.user.siteOwner && <SiteOwnerBadge />}
            </p>
            <time dateTime={moment.createdAt.toISOString()} className="text-xs text-fg-muted">
              {moment.createdAt.toLocaleString('zh-CN', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </time>
          </div>
        </div>

        {/* 正文（Markdown 渲染） */}
        <MarkdownRenderer
          content={moment.content}
          className="mt-4 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
        />

        {/* 图片预览 */}
        {lightboxNode}
      </article>

      {/* 上一篇 / 下一篇 */}
      {(prev || next) && (
        <nav className="mt-6 grid gap-3 sm:grid-cols-2 anim-fade-in">
          {prev ? (
            <Link
              href={`/moments/${prev.id}`}
              className="group rounded-lg border border-line bg-bg p-4 transition-all duration-200 hover:border-primary/40 hover:shadow-md active:scale-[0.99]"
            >
              <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                <ArrowLeft className="w-3.5 h-3.5" />
                上一篇
              </span>
              <p className="mt-1.5 line-clamp-2 text-sm group-hover:text-primary transition-colors duration-200">
                {prev.content}
              </p>
            </Link>
          ) : (
            <span hidden />
          )}
          {next ? (
            <Link
              href={`/moments/${next.id}`}
              className="group rounded-lg border border-line bg-bg p-4 text-right transition-all duration-200 hover:border-primary/40 hover:shadow-md active:scale-[0.99]"
            >
              <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                下一篇
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
              <p className="mt-1.5 line-clamp-2 text-sm group-hover:text-primary transition-colors duration-200">
                {next.content}
              </p>
            </Link>
          ) : (
            <span hidden />
          )}
        </nav>
      )}

      <p className="mt-8 inline-flex items-center gap-1.5 text-xs text-fg-muted">
        <CloudRain className="w-3.5 h-3.5 text-primary" />
        来自说说时间流
      </p>
    </div>
  );
}
