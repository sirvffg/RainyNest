'use client';

// components/link/LinksViews.tsx — 友链页申请入口：
// mode=page 在 /links 页内切换申请视图（不跳转）；mode=modal 弹窗卡片（申请要求 + 申请友链两个按钮）
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, X } from 'lucide-react';
import { LinkSiteFields, type LinkSiteGuideInfo } from './LinkSiteGuide';

interface Props {
  enabled: boolean;
  mode: 'page' | 'modal';
  /** 列表视图页头（标题 + 数量），可不传（主题模板覆盖时） */
  header?: ReactNode;
  listView: ReactNode;
  /** 页面模式下的申请视图（本站详情 + 申请表单） */
  applyView: ReactNode;
  /** 弹窗模式下的申请表单（站点原生 LinkApplyForm，嵌入式） */
  applyForm: ReactNode;
  /** 已渲染的申请要求（条款）HTML */
  terms: string | null;
  /** 本站信息（弹窗模式下「本站信息」按钮展示） */
  siteInfo?: LinkSiteGuideInfo | null;
}

export default function LinksViews({
  enabled,
  mode,
  header,
  listView,
  applyView,
  applyForm,
  terms,
  siteInfo,
}: Props) {
  const [view, setView] = useState<'list' | 'apply'>('list');
  const [requirementsOpen, setRequirementsOpen] = useState(false);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);

  const switchView = (next: 'list' | 'apply') => {
    setView(next);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Esc 关闭弹窗
  useEffect(() => {
    if (!requirementsOpen && !applyOpen && !siteInfoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRequirementsOpen(false);
        setApplyOpen(false);
        setSiteInfoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requirementsOpen, applyOpen, siteInfoOpen]);

  // 弹窗打开时锁定页面滚动
  useEffect(() => {
    if (!requirementsOpen && !applyOpen && !siteInfoOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [requirementsOpen, applyOpen, siteInfoOpen]);

  const termsHtml = (terms || '').trim();

  // 页面模式：页内切换申请视图
  if (mode === 'page' && view === 'apply') {
    return (
      <div className="anim-fade-in">
        <button
          type="button"
          onClick={() => switchView('list')}
          className="inline-flex items-center gap-1.5 text-sm text-fg-muted transition-all duration-200 hover:text-primary active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
          返回列表
        </button>
        <div className="anim-fade-in-up">{applyView}</div>
      </div>
    );
  }

  const actions = enabled ? (
    mode === 'modal' ? (
      <div className="inline-flex flex-wrap items-center justify-end gap-2.5">
        {siteInfo && (
          <button
            type="button"
            onClick={() => setSiteInfoOpen(true)}
            className="inline-flex items-center justify-center rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-95"
          >
            本站信息
          </button>
        )}
        <button
          type="button"
          onClick={() => setRequirementsOpen(true)}
          className="inline-flex items-center justify-center rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-95"
        >
          申请要求
        </button>
        <button
          type="button"
          onClick={() => setApplyOpen(true)}
          className="inline-flex items-center justify-center rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-95"
        >
          申请友链
        </button>
      </div>
    ) : (
      <button
        type="button"
        onClick={() => switchView('apply')}
        className="inline-flex items-center justify-center rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-95"
      >
        申请友链
      </button>
    )
  ) : null;

  return (
    <div className="anim-fade-in">
      {header ? (
        <div className="flex flex-wrap items-start justify-between gap-4">
          {header}
          {actions}
        </div>
      ) : (
        actions && <div className="mb-4 flex justify-end">{actions}</div>
      )}
      <div className="anim-fade-in-up">{listView}</div>

      {requirementsOpen &&
        createPortal(
          <div className="fixed inset-0 z-[55] flex items-end justify-center sm:items-center sm:p-4">
            <div
              className="absolute inset-0 bg-black/50 anim-fade-in"
              onClick={() => setRequirementsOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="申请要求"
              className="anim-scale-in relative flex max-h-[92vh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-xl border border-line bg-bg shadow-xl sm:rounded-lg"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
                <h2 className="text-base font-semibold">申请要求</h2>
                <button
                  type="button"
                  onClick={() => setRequirementsOpen(false)}
                  aria-label="关闭"
                  className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-90"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="overflow-y-auto px-5 py-4 text-[15px] leading-[1.8] text-fg-muted">
                {termsHtml ? (
                  <div
                    className="comment-content"
                    dangerouslySetInnerHTML={{ __html: termsHtml }}
                  />
                ) : (
                  <p>暂未设置申请要求 请先添加本站为友链 再提交申请 审核通过后展示</p>
                )}
              </div>
              <div className="shrink-0 border-t border-line px-5 py-3">
                <button
                  type="button"
                  onClick={() => setRequirementsOpen(false)}
                  className="w-full rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-[0.98]"
                >
                  知道了
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {siteInfoOpen &&
        siteInfo &&
        createPortal(
          <div className="fixed inset-0 z-[55] flex items-end justify-center sm:items-center sm:p-4">
            <div
              className="absolute inset-0 bg-black/50 anim-fade-in"
              onClick={() => setSiteInfoOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="本站信息"
              className="anim-scale-in relative flex max-h-[92vh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-xl border border-line bg-bg shadow-xl sm:rounded-lg"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
                <h2 className="text-base font-semibold">本站信息</h2>
                <button
                  type="button"
                  onClick={() => setSiteInfoOpen(false)}
                  aria-label="关闭"
                  className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-90"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="overflow-y-auto px-5 py-4">
                <LinkSiteFields site={siteInfo} />
              </div>
              <div className="shrink-0 border-t border-line px-5 py-3">
                <button
                  type="button"
                  onClick={() => setSiteInfoOpen(false)}
                  className="w-full rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-[0.98]"
                >
                  知道了
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {applyOpen &&
        createPortal(
          <div className="fixed inset-0 z-[55] flex items-end justify-center sm:items-center sm:p-4">
            <div
              className="absolute inset-0 bg-black/50 anim-fade-in"
              onClick={() => setApplyOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="申请友链"
              className="anim-scale-in relative flex max-h-[92vh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-xl border border-line bg-bg shadow-xl sm:rounded-lg"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
                <h2 className="text-base font-semibold">申请友链</h2>
                <button
                  type="button"
                  onClick={() => setApplyOpen(false)}
                  aria-label="关闭"
                  className="rounded p-1.5 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-fg active:scale-90"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="overflow-y-auto px-5 py-4">{applyForm}</div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
