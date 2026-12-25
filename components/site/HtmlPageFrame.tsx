// components/site/HtmlPageFrame.tsx — HTML 页面沙箱渲染
// 页面正文为 html 时通过 iframe srcdoc 隔离渲染 脚本可执行 且可直接 fetch 站内接口
'use client';

import { useCallback, useEffect, useRef } from 'react';

const BASE_STYLE = [
  'html,body{margin:0;padding:0;background:transparent;}',
  'body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;color:inherit;line-height:1.6;}',
  'img,video,svg{max-width:100%;}',
  'a{color:inherit;}',
].join('');

// 页面内脚本可调用 RNCaptcha.request() 借用父页面的统一人机验证组件
// resolve { code, token, disabled }，用户取消时 reject
const CAPTCHA_BRIDGE = [
  '(function(){',
  'var seq=0,pending={};',
  'window.addEventListener("message",function(e){',
  'var d=e.data||{};if(d.type!=="rn:captcha:result")return;',
  'var p=pending[d.id];if(!p)return;delete pending[d.id];',
  'if(d.cancelled){p.reject(new Error("cancelled"));return;}',
  'p.resolve({code:d.code||"",token:d.token||"",disabled:!!d.disabled});',
  '});',
  'window.RNCaptcha={request:function(opts){opts=opts||{};',
  'return new Promise(function(resolve,reject){',
  'var id="c"+(++seq)+"_"+Math.random().toString(36).slice(2);',
  'pending[id]={resolve:resolve,reject:reject};',
  'window.parent.postMessage({type:"rn:captcha:request",id:id,scene:opts.scene||"link-apply"},"*");',
  '});}};',
  '})();',
].join('');

export default function HtmlPageFrame({ html }: { html: string }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // 跟随内容高度 避免 iframe 内部出现滚动条
  const syncHeight = useCallback(() => {
    const frame = iframeRef.current;
    const doc = frame?.contentDocument;
    if (!frame || !doc) return;
    const height = Math.max(
      doc.documentElement?.scrollHeight ?? 0,
      doc.body?.scrollHeight ?? 0
    );
    if (height > 0) frame.style.height = `${height}px`;
  }, []);

  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame) return;

    let observer: ResizeObserver | null = null;
    let timer = 0;

    const bind = () => {
      syncHeight();
      // 脚本渲染内容后再量一次
      window.clearTimeout(timer);
      timer = window.setTimeout(syncHeight, 150);
      const body = frame.contentDocument?.body;
      observer?.disconnect();
      if (body && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => syncHeight());
        observer.observe(body);
      }
    };

    frame.addEventListener('load', bind);
    if (frame.contentDocument?.readyState === 'complete') bind();
    window.addEventListener('resize', syncHeight);

    return () => {
      frame.removeEventListener('load', bind);
      window.removeEventListener('resize', syncHeight);
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [html, syncHeight]);

  const srcDoc = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${BASE_STYLE}</style>`,
    `<script>${CAPTCHA_BRIDGE}</script></head><body>${html}</body></html>`,
  ].join('');

  return (
    <iframe
      ref={iframeRef}
      title="HTML 页面内容"
      srcDoc={srcDoc}
      // allow-same-origin 用于读取文档高度和同源 fetch 站内接口；
      // allow-top-navigation-by-user-activation 让页面内 target="_top" 链接在点击后能跳转到站内页面
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-top-navigation-by-user-activation"
      className="anim-fade-in w-full border-0"
      style={{ height: 320, minHeight: 320 }}
    />
  );
}
