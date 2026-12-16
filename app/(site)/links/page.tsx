// app/(site)/links/page.tsx — 友链墙（按分组展示 + 访客申请入口，可被主题 templates/links.tsx 覆盖）
import { Link2 } from 'lucide-react';
import { db } from '@/lib/prisma';
import LinkCard, { type LinkCardData } from '@/components/link/LinkCard';
import LinkApplyForm from '@/components/link/LinkApplyForm';
import { resolveSystemTemplate, type LinksTemplateProps } from '@/lib/theme/templates';
import { getSiteSetting } from '@/lib/site';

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

  try {
    const [groups, rows, site] = await Promise.all([
      db.linkGroup.findMany({ orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
      db.link.findMany({ where: { status: 'PUBLISHED' }, orderBy: { order: 'asc' } }),
      getSiteSetting(),
    ]);
    applicationEnabled = site.linkApplicationEnabled;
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
        <LinkApplyForm enabled={applicationEnabled} />
      </>
    );
  }

  return (
    <div>
      <header className="anim-fade-in-up">
        <h1 className="text-3xl font-bold inline-flex items-center gap-3">
          <Link2 className="w-7 h-7 text-primary" />
          友情链接
        </h1>
        <p className="mt-2 text-fg-muted text-sm">
          共 {links.length} 个站点{sections.length > 1 ? ` · ${sections.length} 个分组` : ''}
        </p>
      </header>

      {listNode}
      <LinkApplyForm enabled={applicationEnabled} />
    </div>
  );
}
