'use client';

// components/shared/EmailDomainHint.tsx — 注册 / 友链申请邮箱旁的小图标
// 提示框渲染到 body（fixed 定位），避免被表单后续输入框压住或裁切
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

interface EmailRules {
  qqDigitsOnly: boolean;
  blockPlusAlias: boolean;
  blockGmailDot: boolean;
}

const RULE_TITLES: { key: keyof EmailRules; title: string }[] = [
  { key: 'qqDigitsOnly', title: 'QQ 邮箱仅允许纯数字' },
  { key: 'blockPlusAlias', title: '禁止 Gmail/Outlook 的 + 别名' },
  { key: 'blockGmailDot', title: '禁止 Gmail 点号变体' },
];

const TOOLTIP_WIDTH = 288;

export default function EmailDomainHint({ className = '' }: { className?: string }) {
  const [domains, setDomains] = useState<string[] | null>(null);
  const [rules, setRules] = useState<EmailRules | null>(null);
  const [mounted, setMounted] = useState(false);
  // 提示框相对视口的位置（打开时按图标位置计算）
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => setMounted(true), []);
  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);

  useEffect(() => {
    if (!pos || domains) return;
    let alive = true;
    fetch('/api/site/email-domains')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive) return;
        setDomains(Array.isArray(data?.domains) ? data.domains : []);
        setRules(data?.rules ?? { qqDigitsOnly: false, blockPlusAlias: false, blockGmailDot: false });
      })
      .catch(() => {
        if (!alive) return;
        setDomains([]);
        setRules({ qqDigitsOnly: false, blockPlusAlias: false, blockGmailDot: false });
      });
    return () => {
      alive = false;
    };
  }, [pos, domains]);

  function open() {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.min(
      Math.max(8, rect.right - TOOLTIP_WIDTH),
      window.innerWidth - TOOLTIP_WIDTH - 8
    );
    setPos({ top: rect.bottom + 8, left });
  }

  /** 延迟关闭，留出鼠标从图标移到提示框的时间 */
  function scheduleClose() {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setPos(null), 120);
  }

  // 只展示后台已开启的规则
  const activeRules = rules ? RULE_TITLES.filter((rule) => rules[rule.key]) : [];

  return (
    <>
      <span
        ref={anchorRef}
        className={`inline-flex items-center ${className}`}
        onMouseEnter={open}
        onMouseLeave={scheduleClose}
      >
        <button
          type="button"
          onFocus={open}
          onBlur={scheduleClose}
          aria-label="允许注册的邮箱域名与规则"
          className="inline-flex items-center text-fg-muted transition-colors duration-200 hover:text-primary"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </span>

      {mounted &&
        pos &&
        createPortal(
          <span
            style={{ top: pos.top, left: pos.left, width: TOOLTIP_WIDTH }}
            onMouseEnter={open}
            onMouseLeave={scheduleClose}
            className="anim-fade-in fixed z-[80] block max-h-[60vh] overflow-auto rounded-lg border border-line bg-bg p-3 text-left text-xs leading-relaxed text-fg-muted shadow-xl"
          >
            <span className="mb-1 block font-medium text-fg">允许注册的邮箱域名</span>
            <span className="block">
              {domains === null ? '加载中' : domains.length === 0 ? '本站不限制邮箱域名' : domains.join('  ')}
            </span>

            {activeRules.length > 0 && (
              <>
                <span className="mt-2 block border-t border-line pt-2 font-medium text-fg">邮箱规则</span>
                {activeRules.map((rule) => (
                  <span key={rule.key} className="mt-1 block text-fg">
                    {rule.title}
                  </span>
                ))}
              </>
            )}
          </span>,
          document.body
        )}
    </>
  );
}
