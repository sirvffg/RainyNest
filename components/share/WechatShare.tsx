'use client';

import { useEffect } from 'react';

// 微信公众号自定义分享：只在微信内置浏览器里生效，签名参数由 /api/wechat/jssdk 服务端签发
// 分享内容直接复用页面已有的 Open Graph meta（lib/seo/meta.ts），不为每个页面单独传参
const SDK_SRC = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';

interface WxShareData {
  title: string;
  desc: string;
  link: string;
  imgUrl: string;
}

interface WxSdk {
  config: (options: Record<string, unknown>) => void;
  ready: (callback: () => void) => void;
  error: (callback: () => void) => void;
  updateAppMessageShareData: (data: WxShareData) => void;
  updateTimelineShareData: (data: WxShareData) => void;
}

function getWx(): WxSdk | undefined {
  return (window as unknown as { wx?: WxSdk }).wx;
}

/** 动态注入官方 SDK，失败静默（分享退化成微信默认行为） */
function loadSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (getWx()) return resolve();
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('jweixin 加载失败'));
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

export default function WechatShare() {
  useEffect(() => {
    if (!/MicroMessenger/i.test(navigator.userAgent)) return;
    let cancelled = false;

    const shareLink = window.location.href.split('#')[0];

    (async () => {
      const res = await fetch(`/api/wechat/jssdk?url=${encodeURIComponent(shareLink)}`);
      if (!res.ok || cancelled) return;
      const config = (await res.json()) as {
        appId?: string;
        timestamp?: number;
        nonceStr?: string;
        signature?: string;
        debug?: boolean;
      };
      if (!config.appId || !config.signature) return;

      await loadSdk();
      const wx = getWx();
      if (cancelled || !wx) return;

      wx.config({
        debug: config.debug === true,
        appId: config.appId,
        timestamp: config.timestamp,
        nonceStr: config.nonceStr,
        signature: config.signature,
        jsApiList: ['updateAppMessageShareData', 'updateTimelineShareData'],
      });
      wx.error(() => {});

      wx.ready(() => {
        const data: WxShareData = {
          title: metaContent('og:title') || document.title,
          desc: metaContent('og:description') || metaContent('description'),
          link: shareLink,
          imgUrl: absoluteUrl(metaContent('og:image')),
        };
        wx.updateAppMessageShareData(data);
        wx.updateTimelineShareData(data);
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
