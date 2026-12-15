'use client';

// components/admin/AuthorAvatars.tsx — 作者头像组：多个头像重叠排列 + 悬停提示
// 当前文章 / 页面是单作者，传入一个用户就是单头像；以后支持多作者会自动堆叠
// 提示条用 portal 挂到 body 上，避免被列表滚动容器的 overflow 裁切
import { useState } from 'react';
import { createPortal } from 'react-dom';

interface AuthorUser {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

interface TipState {
  name: string;
  x: number;
  y: number;
}

export default function AuthorAvatars({
  users,
  max = 3,
}: {
  users: (AuthorUser | null | undefined)[];
  /** 最多显示几个头像，其余折叠为 +N */
  max?: number;
}) {
  const [tip, setTip] = useState<TipState | null>(null);
  const list = users.filter((u): u is AuthorUser => !!u);
  if (list.length === 0) return <span className="text-xs text-fg-muted">-</span>;

  const visible = list.slice(0, max);
  const rest = list.length - visible.length;

  const showTip = (event: React.MouseEvent<HTMLElement>, name: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(rect.left + rect.width / 2, 64), window.innerWidth - 64);
    setTip({ name, x, y: rect.bottom + 8 });
  };

  return (
    <>
      <span className="flex select-none items-center">
        {visible.map((user, i) => {
          const name = user.displayName || user.username;
          const stack = i === 0 ? 'z-30' : i === 1 ? 'z-20' : 'z-10';
          return (
            <span
              key={user.id}
              // 左侧头像压住右侧，悬停时抬到最上层
              className={`group relative ${stack} ${i === 0 ? '' : '-ml-2'} hover:z-40 focus-within:z-40`}
              onMouseEnter={(e) => showTip(e, name)}
              onMouseLeave={() => setTip(null)}
            >
              {user.avatar ? (
                <img
                  src={user.avatar}
                  alt={name}
                  loading="lazy"
                  className="h-6 w-6 rounded-full object-cover ring-2 ring-bg transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:scale-110"
                />
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-bg-secondary text-[11px] font-medium text-fg-muted ring-2 ring-bg transition-all duration-200 group-hover:-translate-y-0.5 group-hover:text-primary">
                  {name.slice(0, 1).toUpperCase()}
                </span>
              )}
            </span>
          );
        })}
        {rest > 0 && (
          <span className="-ml-2 flex h-6 w-6 items-center justify-center rounded-full bg-bg-secondary text-[10px] font-medium text-fg-muted ring-2 ring-bg">
            +{rest}
          </span>
        )}
      </span>
      {tip &&
        createPortal(
          <span
            className="anim-fade-in pointer-events-none fixed z-[90] -translate-x-1/2 select-none whitespace-nowrap rounded-md bg-fg px-2 py-1 text-[11px] font-normal text-bg shadow-[0_6px_20px_rgba(15,23,42,0.18)]"
            style={{ left: tip.x, top: tip.y }}
          >
            {tip.name}
          </span>,
          document.body
        )}
    </>
  );
}
