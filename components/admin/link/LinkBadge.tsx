'use client';

// components/admin/link/LinkBadge.tsx — 友链徽章（仿 Halo 链接卡片：图标 + 名称 + 地址 + 状态行）
import { Activity, ExternalLink, Globe, Link2, Mail, Pencil, Star, Trash2, UserRound } from 'lucide-react';

export interface LinkBadgeData {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  contact?: string | null;
  status: string;
  checkState: string;
  checkStatusCode: number | null;
  checkError: string | null;
  backlinkScanUrl: string | null;
  backlinkState: string;
  /** 精选友链 */
  featured?: boolean;
  /** 归属账号：已关联时显示用户名 */
  owner?: { id: string; username: string } | null;
}

interface Props {
  link: LinkBadgeData;
  selectMode?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** 未关联账号时点击：打开绑定 / 新建用户弹窗 */
  onBindOwner?: () => void;
  /** 已关联账号时点击用户名：查看用户 / 换绑 */
  onOwnerClick?: () => void;
  /** 点击反链状态：单独检测这条友链 */
  onVerify?: () => void;
}

function accessMeta(link: LinkBadgeData) {
  if (link.checkState === 'ACCESSIBLE') {
    return { label: '正常', className: 'text-primary', title: `最近检测：HTTP ${link.checkStatusCode ?? 200}` };
  }
  if (link.checkState === 'INACCESSIBLE') {
    return {
      label: '异常',
      className: 'text-red-500',
      title: link.checkError ? `检测失败：${link.checkError}` : '链接无法访问',
    };
  }
  return { label: '待检', className: 'text-fg-muted', title: '尚未检测' };
}

function backlinkMeta(link: LinkBadgeData) {
  if (!link.backlinkScanUrl) return null;
  if (link.backlinkState === 'FOUND') return { label: '反链', className: 'text-primary', title: '对方页面已链接本站' };
  if (link.backlinkState === 'MISSING') return { label: '无反链', className: 'text-amber-600', title: '对方页面未找到本站链接' };
  if (link.backlinkState === 'FAILED') return { label: '反链失败', className: 'text-red-500', title: '反链页面无法访问' };
  return { label: '反链待检', className: 'text-fg-muted', title: '尚未检测反链' };
}

export default function LinkBadge({
  link,
  selectMode,
  selected,
  onToggle,
  onEdit,
  onDelete,
  onBindOwner,
  onOwnerClick,
  onVerify,
}: Props) {
  const access = accessMeta(link);
  const backlink = backlinkMeta(link);

  return (
    <div
      role={selectMode ? 'checkbox' : 'button'}
      aria-checked={selectMode ? selected : undefined}
      tabIndex={0}
      onClick={() => (selectMode ? onToggle?.() : onEdit?.())}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectMode) onToggle?.();
          else onEdit?.();
        }
      }}
      className={`group relative flex min-h-[4.6rem] cursor-pointer flex-col gap-1.5 overflow-hidden rounded-lg border bg-bg-secondary/40 p-2.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-bg-secondary hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
        selectMode && selected ? 'border-primary ring-1 ring-primary/30' : 'border-line'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {selectMode ? (
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center">
            <input
              type="checkbox"
              checked={!!selected}
              onChange={() => onToggle?.()}
              onClick={(e) => e.stopPropagation()}
              className="h-4 w-4"
              aria-label={`选择 ${link.name}`}
            />
          </span>
        ) : link.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={link.logo}
            alt={link.name}
            className="h-[30px] w-[30px] shrink-0 rounded-md bg-bg object-cover shadow-[0_0_0_1px_rgba(15,23,42,0.08)]"
          />
        ) : (
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md bg-bg">
            <Globe className="h-4 w-4 text-fg-muted" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-[13px] font-medium leading-[18px] ${
              link.status === 'PUBLISHED' ? '' : 'text-fg-muted line-through'
            }`}
            title={link.name}
          >
            {link.name}
          </p>
          <p className="truncate text-xs leading-4 text-fg-muted" title={link.url}>
            {link.url}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-[10px] font-medium">
        {link.featured && (
          <span className="inline-flex items-center gap-1 text-amber-600" title="精选友链：前台排序优先">
            <Star className="h-3 w-3 fill-current opacity-90" />
            精选
          </span>
        )}
        <span className={`inline-flex items-center gap-1 ${access.className}`} title={access.title}>
          <Activity className="h-3 w-3 opacity-80" />
          {access.label}
        </span>
        {backlink &&
          (!selectMode && onVerify ? (
            <button
              type="button"
              title={`${backlink.title} 点击立即检测这条友链`}
              onClick={(e) => {
                e.stopPropagation();
                onVerify();
              }}
              className={`inline-flex items-center gap-1 rounded px-1 py-0.5 transition-all duration-200 hover:bg-bg active:scale-95 ${backlink.className}`}
            >
              <Link2 className="h-3 w-3 opacity-80" />
              {backlink.label}
            </button>
          ) : (
            <span className={`inline-flex items-center gap-1 ${backlink.className}`} title={backlink.title}>
              <Link2 className="h-3 w-3 opacity-80" />
              {backlink.label}
            </span>
          ))}
        {link.contact && (
          <span className="inline-flex min-w-0 items-center gap-1 text-fg-muted" title={`联系方式：${link.contact}`}>
            <Mail className="h-3 w-3 shrink-0 opacity-80" />
            <span className="max-w-[9rem] truncate">{link.contact}</span>
          </span>
        )}
        {link.owner ? (
          !selectMode && onOwnerClick ? (
            <button
              type="button"
              title={`已关联账号：${link.owner.username} 点击查看或换绑`}
              onClick={(e) => {
                e.stopPropagation();
                onOwnerClick();
              }}
              className="inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-fg-muted transition-all duration-200 hover:bg-bg hover:text-primary active:scale-95"
            >
              <UserRound className="h-3 w-3 shrink-0 opacity-80" />
              <span className="max-w-[7rem] truncate">{link.owner.username}</span>
            </button>
          ) : (
            <span
              className="inline-flex min-w-0 items-center gap-1 text-fg-muted"
              title={`已关联账号：${link.owner.username}`}
            >
              <UserRound className="h-3 w-3 shrink-0 opacity-80" />
              <span className="max-w-[7rem] truncate">{link.owner.username}</span>
            </span>
          )
        ) : (
          !selectMode &&
          onBindOwner && (
            <button
              type="button"
              title="未关联账号 点击绑定已有用户或用联系方式新建"
              onClick={(e) => {
                e.stopPropagation();
                onBindOwner();
              }}
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-fg-muted transition-all duration-200 hover:bg-bg hover:text-primary active:scale-95"
            >
              <UserRound className="h-3 w-3 opacity-80" />
              未关联
            </button>
          )
        )}
        {!selectMode && (
          <span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
            <a
              href={link.url}
              target="_blank"
              rel="noreferrer"
              title="打开站点"
              onClick={(e) => e.stopPropagation()}
              className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg hover:text-primary active:scale-90"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              title="编辑"
              onClick={(e) => {
                e.stopPropagation();
                onEdit?.();
              }}
              className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg hover:text-primary active:scale-90"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="删除"
              onClick={(e) => {
                e.stopPropagation();
                onDelete?.();
              }}
              className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-red-50 hover:text-red-500 active:scale-90"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
