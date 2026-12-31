'use client';

import { useEffect } from 'react';

// 钉钉自定义分享：只在钉钉容器内（UA 含 DingTalk）生效，
// dd.config 签名参数由 /api/dingtalk/jssdk 服务端签发，分享内容复用页面已有的 Open Graph meta
const SDK_SRC = 'https://g.alicdn.com/dingding/dingtalk-jsapi/3.0.25/dingtalk.open.js';

interface DingtalkSdk {
  config: (options: Record<string, unknown>) => void;
  ready: (callback: () => void) => void;
  error: (callback: (err: unknown) => void) => void;
  biz: {
    util: {
      share: (options: Record<string, unknown>) => void;
    };
  };
}

function getDd(): DingtalkSdk | undefined {
  return (window as unknown as { dd?: DingtalkSdk }).dd;
}

/** 动态注入钉钉 JSAPI，失败静默（分享退化成客户端默认行为） */
function loadSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (getDd()) return resolve();
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('dingtalk.open 加载失败'));
    document.head.appendChild(script);
  });
}

function metaContent(property: string): string {
  const el = document.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
  return el?.content?.trim() || '';
}

/** 分享缩略图必须是绝对地址，站内相对路径按当前域名补全 */
function absoluteUrl(value: string): string {
  if (!value) return '';
  try {
    return new URL(value, window.location.origin).href;
  } catch {
    return '';
  }
}

export default function DingtalkShare() {
  useEffect(() => {
    if (!/DingTalk/i.test(navigator.userAgent)) return;
    let cancelled = false;

    const shareLink = window.location.href.split('#')[0];

    (async () => {
      const res = await fetch(`/api/dingtalk/jssdk?url=${encodeURIComponent(shareLink)}`);
      if (!res.ok || cancelled) return;
      const config = (await res.json()) as {
        corpId?: string;
        agentId?: string;
        timeStamp?: number;
        nonceStr?: string;
        signature?: string;
      };
      if (!config.corpId || !config.agentId || !config.signature) return;

      await loadSdk();
      const dd = getDd();
      if (cancelled || !dd) return;

      dd.error(() => {});
      dd.config({
        agentId: config.agentId,
        corpId: config.corpId,
        timeStamp: config.timeStamp,
        nonceStr: config.nonceStr,
        signature: config.signature,
        jsApiList: ['biz.util.share'],
      });

      dd.ready(() => {
        if (cancelled) return;
        dd.biz.util.share({
          type: 0,
          url: shareLink,
          title: metaContent('og:title') || document.title,
          content: metaContent('og:description') || metaContent('description'),
          image: absoluteUrl(metaContent('og:image')),
        });
      });
    })().catch(() => {
      // 任何失败都静默：分享不可用不影响页面本身
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
