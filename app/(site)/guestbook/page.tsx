// app/(site)/guestbook/page.tsx — 留言板（独立于评论系统）
import type { Metadata } from 'next';
import { NotebookPen } from 'lucide-react';
import GuestbookBoard from '@/components/guestbook/GuestbookBoard';
import { getSiteSetting } from '@/lib/site';
import { socialMeta } from '@/lib/seo/meta';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteSetting();
  return {
    title: '留言板',
    alternates: { canonical: '/guestbook' },
    ...socialMeta(site, { title: '留言板' }),
  };
}

export default async function GuestbookPage() {
  const site = await getSiteSetting();
  const enabled = site.guestbookEnabled !== false;
  const title = site.guestbookPageTitle || '留言板';
  const subtitle = (site.guestbookPageSubtitle || '').trim();

  return (
    <div className="mx-auto w-full max-w-3xl">
      <header className="anim-fade-in-up">
        <h1 className="inline-flex items-center gap-3 text-3xl font-bold">
          <NotebookPen className="h-7 w-7 text-primary" />
          {title}
        </h1>
        {subtitle && <p className="mt-2 text-sm text-fg-muted">{subtitle}</p>}
      </header>

      {enabled ? (
        <GuestbookBoard
          moderation={site.guestbookModeration !== false}
          allowAnonymous={site.guestbookAllowAnonymous !== false}
        />
      ) : (
        <div className="mt-10 rounded-xl border border-dashed border-line bg-bg-secondary/30 p-12 text-center text-sm text-fg-muted anim-fade-in">
          留言板已关闭 感谢你的到访
        </div>
      )}
    </div>
  );
}
