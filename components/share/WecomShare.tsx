'use client';

import { useEffect } from 'react';

// 企业微信自定义分享：只在企业微信内置浏览器（UA 含 wxwork）里生效，
// agentConfig 签名参数由 /api/wecom/jssdk 服务端签发，分享内容复用页面已有的 Open Graph meta
const SDK_SRC = 'https://res.wx.qq.com/wwopen/js/jwxwork-1.0.0.js';

interface SharePayload {
  title: string;
  desc: string;
  link: string;
  imgUrl: string;
}

interface WxWorkSdk {
  agentConfig: (options: Record<string, unknown>) => void;
  invoke: (
    api: string,
    data: SharePayload,
    callback?: (res: { err_msg?: string }) => void
  ) => void;
}

function getWx(): WxWorkSdk | undefined {
  return (window as unknown as { wx?: WxWorkSdk }).wx;
}

/** 动态注入企业微信 JS-SDK，失败静默（分享退化成客户端默认行为） */
function loadSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (getWx()) return resolve();
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('jwxwork 加载失败'));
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

export default function WecomShare() {
  useEffect(() => {
    if (!/wxwork/i.test(navigator.userAgent)) return;
    let cancelled = false;

    const shareLink = window.location.href.split('#')[0];

    (async () => {
      const res = await fetch(`/api/wecom/jssdk?url=${encodeURIComponent(shareLink)}`);
      if (!res.ok || cancelled) return;
      const config = (await res.json()) as {
        corpId?: string;
        agentId?: string;
        timestamp?: number;
        nonceStr?: string;
        signature?: string;
      };
      if (!config.corpId || !config.agentId || !config.signature) return;

      await loadSdk();
      const wx = getWx();
      if (cancelled || !wx) return;

      const data: SharePayload = {
        title: metaContent('og:title') || document.title,
        desc: metaContent('og:description') || metaContent('description'),
        link: shareLink,
        imgUrl: absoluteUrl(metaContent('og:image')),
      };

      wx.agentConfig({
        corpid: config.corpId,
        agentid: config.agentId,
        timestamp: config.timestamp,
        nonceStr: config.nonceStr,
        signature: config.signature,
        jsApiList: ['shareAppMessage', 'shareWechatMessage'],
        success: () => {
          if (cancelled) return;
          // 写入分享内容：shareAppMessage 用于会话，shareWechatMessage 用于转发到微信
          wx.invoke('shareAppMessage', data);
          wx.invoke('shareWechatMessage', data);
        },
        fail: () => {},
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
