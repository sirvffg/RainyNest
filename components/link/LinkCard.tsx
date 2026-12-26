// components/link/LinkCard.tsx — 友链卡片
import { Globe, ArrowUpRight, Star } from 'lucide-react';

export interface LinkCardData {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  /** 精选友链：排序优先并显示精选标识 */
  featured?: boolean;
}

export default function LinkCard({ link }: { link: LinkCardData }) {
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative flex items-start gap-3 rounded-lg border border-line bg-bg p-4 transition-all duration-300 hover:border-primary/40 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.99]"
    >
      {link.featured && (
        <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
          <Star className="h-3 w-3 fill-current" />
          精选
        </span>
      )}
      {link.logo ? (
        <img
          src={link.logo}
          alt={link.name}
          loading="lazy"
          className="w-10 h-10 rounded object-cover shrink-0 transition-transform duration-300 group-hover:scale-110"
        />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-bg-secondary text-fg-muted transition-colors duration-200 group-hover:text-primary">
          <Globe className="w-5 h-5" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="inline-flex items-center gap-1 font-semibold group-hover:text-primary transition-colors duration-200">
          <span className="truncate">{link.name}</span>
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-0 -translate-x-1 transition-all duration-200 group-hover:opacity-100 group-hover:translate-x-0" />
        </h2>
        {link.description && (
          <p className="mt-1 text-sm text-fg-muted line-clamp-2 leading-relaxed">
            {link.description}
          </p>
        )}
      </div>
    </a>
  );
}
