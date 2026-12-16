'use client';
// components/comment/LottieEmoji.tsx — Lottie 动态表情懒加载渲染
// 服务端只输出 span + Unicode 兜底，进入视口后才动态加载 lottie-web 和对应 JSON
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

type LottieAnimation = { destroy: () => void };

let lottiePromise: Promise<typeof import('lottie-web').default> | null = null;

function loadLottie() {
  if (!lottiePromise) {
    lottiePromise = import('lottie-web').then((mod) => mod.default);
  }
  return lottiePromise;
}

function useLottieEmojiScan(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let disposed = false;
    const animations = new Map<HTMLElement, LottieAnimation>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          observer.unobserve(el);
          const name = el.dataset.lottie;
          if (!name || el.dataset.lottieReady === '1') continue;
          el.dataset.lottieReady = '1';
          void (async () => {
            try {
              const lottie = await loadLottie();
              if (disposed) return;
              const animation = lottie.loadAnimation({
                container: el,
                renderer: 'svg',
                loop: true,
                autoplay: true,
                path: el.dataset.lottieSrc || `/lottie-emoji/${name}.json`,
              });
              animation.addEventListener('DOMLoaded', () => el.classList.add('is-playing'));
              animations.set(el, animation);
            } catch {
              // 加载失败保留 Unicode 兜底
              el.dataset.lottieReady = '0';
            }
          })();
        }
      },
      { rootMargin: '150px 0px' }
    );

    const scan = () => {
      root.querySelectorAll<HTMLElement>('.rn-lottie-emoji[data-lottie]').forEach((el) => {
        if (el.dataset.lottieReady !== '1') observer.observe(el);
      });
    };

    scan();
    const mutation = new MutationObserver((records) => {
      // 评论刷新或切换分页时销毁已移除节点上的动画，避免后台持续播放
      for (const record of records) {
        record.removedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          const targets = node.matches('.rn-lottie-emoji')
            ? [node]
            : Array.from(node.querySelectorAll<HTMLElement>('.rn-lottie-emoji'));
          for (const el of targets) {
            const animation = animations.get(el);
            if (animation) {
              animation.destroy();
              animations.delete(el);
            }
          }
        });
      }
      scan();
    });
    mutation.observe(root, { childList: true, subtree: true });

    return () => {
      disposed = true;
      observer.disconnect();
      mutation.disconnect();
      animations.forEach((animation) => animation.destroy());
      animations.clear();
    };
  }, [ref]);
}

/** 渲染评论 HTML 并自动增强其中的动态表情 */
export function LottieEmojiHtml({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLottieEmojiScan(ref);
  return <div ref={ref} className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 包裹任意子节点，自动增强其中的动态表情（用于表情面板） */
export function LottieEmojiScope({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLottieEmojiScan(ref);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
