'use client';

// components/link/LinkSiteGuide.tsx — 友链申请视图里的「本站详情」（可折叠）
import { useState, type ReactNode } from 'react';
import { ChevronDown, Globe } from 'lucide-react';

export interface LinkSiteGuideInfo {
  name: string;
  url: string;
  icon: string;
  description: string;
  email: string;
  rss: string;
}

function Value({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-start gap-2 text-sm">
      <span className="text-fg-muted">{label}</span>
      {value ? (
        href ? (
          <a
            href={href}
            {...(href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})}
            className="min-w-0 break-all text-primary transition-opacity duration-200 hover:opacity-70"
          >
            {value}
          </a>
        ) : (
          <span className="min-w-0 break-all">{value}</span>
        )
      ) : (
        <span className="text-fg-muted">未设置</span>
      )}
    </div>
  );
}

function Panel({
  title,
  icon,
  defaultOpen = false,
  children,
}: {
  title: string;
  icon: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-bg">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-200 hover:bg-bg-secondary/60"
      >
        <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium">
          {icon}
          {title}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-fg-muted">
          {open ? '收起' : '展开'}
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
      {open && <div className="anim-fade-in border-t border-line px-4 py-3">{children}</div>}
    </section>
  );
}

/** 本站信息字段（申请视图折叠面板与「本站信息」弹窗共用） */
export function LinkSiteFields({ site }: { site: LinkSiteGuideInfo }) {
  return (
    <div className="space-y-2">
      <Value label="网站名称" value={site.name} />
      <Value label="网站地址" value={site.url} href={site.url} />
      <Value label="网站图标" value={site.icon} href={site.icon} />
      <Value label="网站简介" value={site.description} />
      <Value
        label="网站邮箱"
        value={site.email}
        href={site.email ? `mailto:${site.email}` : undefined}
      />
      <Value label="网站RSS" value={site.rss} href={site.rss} />
    </div>
  );
}

export default function LinkSiteGuide({ site }: { site: LinkSiteGuideInfo }) {
  return (
    <div className="anim-fade-in-up mt-10">
      <Panel title="本站详情" icon={<Globe className="h-4 w-4 text-primary" />} defaultOpen>
        <LinkSiteFields site={site} />
      </Panel>
    </div>
  );
}
