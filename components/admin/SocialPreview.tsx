// components/admin/SocialPreview.tsx — 社交卡片预览
// OpenGraphPreview：微信 / QQ / Slack / 飞书 / 企业微信 / 钉钉 分享卡片
// TwitterCardPreview：summary / summary_large_image 两种版式
'use client';

import { useEffect, useMemo, useState } from 'react';
import { ImageIcon } from 'lucide-react';

interface OpenGraphPreviewProps {
  title: string;
  description: string;
  image: string;
  host: string;
  siteName: string;
  favicon?: string;
  authorName?: string;
  authorAvatar?: string;
  /** 只渲染这些平台（wechat / qq / slack / feishu / wecom / dingtalk），不传显示全部 */
  platforms?: string[];
}

interface TwitterCardPreviewProps {
  title: string;
  description: string;
  image: string;
  host: string;
  cardType?: string;
}

const OG_TABS = [
  { key: 'wechat', label: '微信' },
  { key: 'qq', label: 'QQ' },
  { key: 'slack', label: 'Slack' },
  { key: 'feishu', label: '飞书' },
  { key: 'wecom', label: '企业微信' },
  { key: 'dingtalk', label: '钉钉' },
] as const;

type OgTabKey = (typeof OG_TABS)[number]['key'];

export function OpenGraphPreview({
  title,
  description,
  image,
  host,
  siteName,
  favicon = '',
  authorName = '',
  authorAvatar = '',
  platforms,
}: OpenGraphPreviewProps) {
  // 只保留调用方指定的平台；未指定时显示全部六项
  const tabs = useMemo(
    () => (platforms?.length ? OG_TABS.filter((item) => platforms.includes(item.key)) : OG_TABS),
    [platforms]
  );
  const [tab, setTab] = useState<OgTabKey>(tabs[0]?.key ?? 'wechat');

  // 平台列表变化后当前 Tab 不可用时切到第一个可用平台
  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((item) => item.key === tab)) setTab(tabs[0].key);
  }, [tabs, tab]);

  const avatar = authorAvatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={authorAvatar} alt="" className="h-10 w-10 rounded-full object-cover" />
  ) : null;

  function renderCard() {
    // 微信：左侧标题 / 描述 / 来源，右下角方形缩略图，外层聊天灰底
    if (tab === 'wechat') {
      return (
        <div className="bg-[#f7f7f7] p-3">
          <div className="flex gap-2 rounded bg-white p-2.5">
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="space-y-1">
                <span className="line-clamp-2 text-[15px] leading-5 text-[#191919]">{title}</span>
                {description && (
                  <span className="line-clamp-2 text-[13px] leading-5 text-[#888888]">{description}</span>
                )}
              </div>
              <div className="inline-flex min-w-0 items-center gap-1">
                {favicon && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={favicon} alt="" className="h-3 w-3 shrink-0 object-contain" />
                )}
                <span className="truncate text-xs text-[#888888]">{siteName || host}</span>
              </div>
            </div>
            <div className="flex h-14 w-14 flex-none items-center justify-center overflow-hidden rounded bg-[#f2f2f2]">
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-5 w-5 text-[#bfbfbf]" />
              )}
            </div>
          </div>
        </div>
      );
    }

    // QQ：左缩略图 + 右侧标题 / 描述 / 域名
    if (tab === 'qq') {
      return (
        <div className="bg-[#f5f6f7] p-3">
          <div className="flex gap-2 rounded bg-white p-2.5">
            <div className="flex h-16 w-16 flex-none items-center justify-center overflow-hidden rounded bg-[#f2f2f2]">
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-5 w-5 text-[#bfbfbf]" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <span className="line-clamp-2 text-sm leading-5 text-black">{title}</span>
              {description && (
                <span className="line-clamp-2 text-xs leading-4 text-[#999999]">{description}</span>
              )}
              <span className="line-clamp-1 break-all text-[11px] text-[#999999]">{host}</span>
            </div>
          </div>
        </div>
      );
    }

    if (tab === 'slack') {
      return (
        <div className="flex gap-2 p-3">
          {avatar && <div className="w-10 flex-none">{avatar}</div>}
          <div className="min-w-0 flex-1 space-y-2">
            <p className="truncate font-semibold text-[#1d1c1d]">{authorName}</p>
            <span className="line-clamp-1 break-all text-sm text-[#2563eb]">{host}</span>
            <div className="flex flex-col gap-1.5 border-l-4 border-[#dddddd] pl-2">
              <div className="inline-flex items-center gap-1">
                {favicon && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={favicon} alt="" className="h-4 w-4 rounded object-contain" />
                )}
                <span className="truncate font-semibold text-[#1d1c1d]">{siteName}</span>
              </div>
              <span className="line-clamp-2 text-sm text-[#1d1c1d]">{title}</span>
              <span className="line-clamp-2 text-sm leading-5 text-[#1d1c1d]">{description}</span>
              {image && (
                <div className="overflow-hidden rounded-lg">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt="" className="w-full object-cover" />
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (tab === 'feishu') {
      return (
        <div className="space-y-2 rounded-lg bg-[#d2e3ff] p-2.5">
          <span className="line-clamp-1 break-all text-sm text-[#2563eb]">{host}</span>
          <div className="space-y-2 rounded-md bg-white p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex min-w-0 items-center gap-2">
                {favicon && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={favicon} alt="" className="h-4 w-4 object-contain" />
                )}
                <span className="truncate text-sm text-[#646a73]">{host}</span>
              </div>
              <span className="shrink-0 text-sm text-[#8f959e]">···</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="line-clamp-2 text-sm text-[#1f2329]">{title}</span>
              <span className="line-clamp-2 text-sm font-light text-[#646a73]">{description}</span>
            </div>
          </div>
        </div>
      );
    }

    if (tab === 'wecom') {
      return (
        <div className="space-y-2 rounded bg-[#e1e1e3] p-2.5">
          <span className="line-clamp-1 break-all text-sm text-[#2563eb]">{host}</span>
          <div className="space-y-1 rounded bg-[#f8f8f8] p-2.5">
            <span className="line-clamp-1 text-sm text-[#1f2329]">{title}</span>
            <div className="flex items-start justify-between gap-1">
              <span className="line-clamp-2 text-xs text-[#6b7280]">{description}</span>
              {image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex justify-end bg-[#f2f3f5] px-2 py-4">
        <div className="flex w-full gap-2 sm:w-3/4">
          <div className="min-w-0 flex-1 space-y-2.5 rounded-md border border-[#e5e6eb] bg-white p-2">
            <span className="line-clamp-1 text-base text-[#1f2329]">{title}</span>
            <div className="flex justify-between gap-2">
              <span className="line-clamp-2 text-xs font-light text-[#9ca3af]">{description}</span>
              {favicon && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={favicon} alt="" className="h-12 w-12 shrink-0 rounded-md object-contain" />
              )}
            </div>
            <div className="border-t border-[#e5e6eb] pt-1">
              <span className="line-clamp-1 break-all text-sm text-[#2563eb]">{host}</span>
            </div>
          </div>
          {avatar && <div className="flex-none">{avatar}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div
        role="tablist"
        aria-label="分享平台"
        className="flex flex-wrap gap-1 rounded-lg border border-line bg-bg-secondary p-1"
      >
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`min-w-[64px] flex-1 rounded px-2 py-1.5 text-xs transition-all duration-200 active:scale-[0.96] ${
              tab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div key={tab} className="anim-fade-in overflow-hidden rounded-lg border border-line">
        {renderCard()}
      </div>
    </div>
  );
}

export function TwitterCardPreview({
  title,
  description,
  image,
  host,
  cardType = 'summary_large_image',
}: TwitterCardPreviewProps) {
  if (cardType === 'summary') {
    return (
      <div className="flex overflow-hidden rounded-xl border border-line bg-bg">
        <div className="flex h-32 w-32 flex-none items-center justify-center overflow-hidden bg-bg-secondary">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="Twitter 卡片预览图" className="h-full w-full object-cover" />
          ) : (
            <ImageIcon className="h-8 w-8 text-[#536471]" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 border-l border-line p-4 text-[15px]">
          <div className="line-clamp-1 break-all text-[#536471]">{host}</div>
          <div className="line-clamp-1 text-[#0f1419]">{title}</div>
          <div className="line-clamp-2 text-[#536471]">{description}</div>
        </div>
      </div>
    );
  }

  if (!image) {
    return <p className="text-sm text-fg-muted">此文章未设置封面图 无法预览</p>;
  }

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-bg">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image} alt="Twitter 卡片预览图" className="aspect-[2/1] w-full object-cover" />
        <div className="absolute bottom-3 left-3 max-w-[calc(100%-1.5rem)] rounded-[4px] border border-black bg-black/75 px-1 py-0.5 text-[13px] text-white">
          <span className="line-clamp-1">{title}</span>
        </div>
      </div>
    </div>
  );
}
