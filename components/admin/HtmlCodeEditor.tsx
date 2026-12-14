// components/admin/HtmlCodeEditor.tsx — HTML 源码编辑器（Monaco / VS Code 内核）
'use client';

import { useEffect, useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import { BookOpen, FileCode2 } from 'lucide-react';

// 本地加载编辑器资源，不走 CDN
loader.config({ paths: { vs: '/monaco/vs' } });

const SAMPLE = `const res = await fetch('/api/posts?size=6');
const data = await res.json(); // data.list 文章数组 data.total 总数`;

interface WidgetDoc {
  tag: string;
  name: string;
  description: string;
  examples: { usage: string; note: string }[];
}

interface ApiDoc {
  path: string;
  note: string;
  auth: 'none' | 'partial' | 'all';
}

export default function HtmlCodeEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [pos, setPos] = useState({ line: 1, column: 1 });
  const [showDocs, setShowDocs] = useState(false);
  // 文档里的组件与接口清单实时从服务端读取，注册新组件 / 新增接口后自动同步
  const [widgets, setWidgets] = useState<WidgetDoc[] | null>(null);
  const [apis, setApis] = useState<ApiDoc[] | null>(null);

  useEffect(() => {
    if (!showDocs || widgets) return;
    let alive = true;
    fetch('/api/console/page-widgets', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        setWidgets(Array.isArray(d?.widgets) ? d.widgets : []);
        setApis(Array.isArray(d?.apis) ? d.apis : []);
      })
      .catch(() => {
        if (!alive) return;
        setWidgets([]);
        setApis([]);
      });
    return () => {
      alive = false;
    };
  }, [showDocs, widgets]);

  // 状态栏跟随光标行列
  const handleMount: OnMount = (editor) => {
    const sync = (p: { lineNumber: number; column: number } | null) =>
      setPos({ line: p?.lineNumber ?? 1, column: p?.column ?? 1 });
    sync(editor.getPosition());
    editor.onDidChangeCursorPosition((e) => sync(e.position));
    editor.setPosition({ lineNumber: 1, column: 1 });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#e3e3e3] bg-white text-[#333333] shadow-sm">
      {/* 窗口标题栏 */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[#e3e3e3] bg-[#f3f3f3] px-3">
        <span className="flex items-center gap-[6px]">
          <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </span>
        <span className="flex-1 truncate text-center font-mono text-[11px] text-[#6b6b6b]">页面源码 — RainyNest</span>
        <span className="hidden font-mono text-[11px] text-[#8a8a8a] sm:inline">沙箱运行 可调用站内接口</span>
      </div>

      {/* 标签页 */}
      <div className="flex h-8 shrink-0 items-stretch border-b border-[#e3e3e3] bg-[#ececec]">
        <button
          type="button"
          onClick={() => setShowDocs(false)}
          className={`flex items-center gap-2 border-t-2 px-3 font-mono text-xs transition-colors duration-200 ${
            showDocs
              ? 'border-transparent text-[#666666] hover:bg-[#f3f3f3]'
              : 'border-[#007acc] bg-white text-[#333333]'
          }`}
        >
          <FileCode2 className="h-3.5 w-3.5 text-[#519aba]" />
          index.html
        </button>
        <button
          type="button"
          onClick={() => setShowDocs(true)}
          className={`flex items-center gap-2 border-t-2 px-3 font-mono text-xs transition-colors duration-200 ${
            showDocs
              ? 'border-[#007acc] bg-white text-[#333333]'
              : 'border-transparent text-[#666666] hover:bg-[#f3f3f3]'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5 text-[#8a8a8a]" />
          使用说明
        </button>
      </div>

      {/* 编辑区 + 文档面板 */}
      <div className="relative min-h-0 flex-1">
        <Editor
          height="100%"
          language="html"
          theme="vs"
          value={value}
          onChange={(next) => onChange(next ?? '')}
          onMount={handleMount}
          loading={<div className="flex h-full items-center justify-center text-xs text-[#8a8a8a]">编辑器加载中</div>}
          options={{
            minimap: { enabled: true, renderCharacters: false, maxColumn: 80 },
            fontSize: 13,
            lineHeight: 20,
            fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace',
            wordWrap: 'off',
            tabSize: 2,
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            automaticLayout: true,
            renderLineHighlight: 'all',
            autoClosingBrackets: 'always',
            formatOnPaste: true,
            padding: { top: 10, bottom: 10 },
            scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
            stickyScroll: { enabled: false },
            bracketPairColorization: { enabled: true },
            guides: { indentation: false },
            overviewRulerBorder: false,
          }}
        />

        {showDocs && (
          <div className="anim-fade-in absolute inset-0 z-10 overflow-auto bg-white px-6 py-5 text-[13px] leading-relaxed text-[#333333]">
            <h3 className="m-0 text-base font-semibold text-[#0f172a]">HTML 页面使用说明</h3>
            <p className="mt-1 text-xs text-[#8a8a8a]">这个模式下你写的是一个完整网页 保存后前台按原样渲染</p>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">运行方式</h4>
            <ul className="m-0 list-disc space-y-1 pl-5 text-[#475569]">
              <li>页面在隔离的 iframe 沙箱中渲染 自带样式与脚本 不会影响站点和其他页面</li>
              <li>支持完整 HTML / CSS / JavaScript 可写 script 标签 事件 动画 请求</li>
              <li>保存后再前台通过 <code className="rounded bg-[#f6f8fc] px-1 py-0.5 font-mono text-xs">/pages/别名</code> 访问</li>
            </ul>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">能执行什么代码</h4>
            <p className="m-0 text-[#475569]">
              <span className="font-semibold text-[#2563eb]">可以</span>
              原生 JavaScript 任意语法（async/await 类 模块 生成器） DOM 操作与事件 动画 Canvas WebGL SVG CSS 动画与过渡
              fetch 与 XHR WebSocket localStorage sessionStorage Web Components IntersectionObserver 等浏览器 API
              也能通过 script 标签从外部 CDN 引入 Chart.js Vue 等运行库
            </p>
            <p className="mb-0 mt-1.5 text-[#475569]">
              <span className="font-semibold text-[#dc2626]">不可以</span>
              Node.js 接口（require fs process）服务端渲染 直接访问数据库 项目内的 React 组件与主题样式
              需要登录权限的写接口（发评论 增删改内容未登录会被拒绝）
            </p>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">可调用的站内接口</h4>
            <p className="m-0 text-[#475569]">
              下列为站点当前注册的 GET 接口 实时读取 app/api 路由文件 直接 fetch 返回 JSON 标注需登录的匿名调用会返回 401
            </p>
            <pre className="mt-2 overflow-auto rounded border border-[#e3e3e3] bg-[#f6f8fc] p-3 font-mono text-xs leading-relaxed text-[#0f172a]">
{apis === null
  ? '接口清单加载中'
  : apis.length === 0
    ? '未扫描到 GET 接口'
    : apis.map((a) => `${a.path.padEnd(30)}${a.note}${a.auth === 'all' ? '（需登录）' : a.auth === 'partial' ? '（部分需登录）' : ''}`).join('\n')}
            </pre>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">示例</h4>
            <pre className="mt-2 overflow-auto rounded border border-[#e3e3e3] bg-[#f6f8fc] p-3 font-mono text-xs leading-relaxed text-[#0f172a]">{SAMPLE}</pre>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">内嵌站级组件</h4>
            <p className="m-0 text-[#475569]">
              在 HTML 任意位置写以下占位标签 保存后由站点渲染真实数据 组件内链接会跳转整站 不局限在 iframe 内
            </p>
            <pre className="m-0 mt-1.5 overflow-x-auto rounded-md bg-[#f8fafc] p-2.5 leading-relaxed text-[#0f172a]">
{widgets === null
  ? '组件清单加载中'
  : widgets.length === 0
    ? '暂无已注册组件'
    : widgets.flatMap((w) => w.examples).map((e) => `${e.usage.padEnd(46)}${e.note}`).join('\n')}
            </pre>
            <p className="m-0 mt-1.5 text-[#94a3b8]">
              清单实时取自组件注册表 新增组件只需在 lib/widgets/page-widgets.ts 里调用 registerPageWidget 注册
            </p>

            <h4 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-[#2563eb]">注意事项</h4>
            <ul className="m-0 list-disc space-y-1 pl-5 text-[#475569]">
              <li>需要站点评论区时 在页面设置里打开「页面底部评论区」评论组件会渲染在 HTML 内容下方</li>
              <li>站点样式类名不会生效 请在自己的 style 里定义样式</li>
              <li>不支持 React 组件 也不参与站点主题；需要服务端数据与复杂交互时请改用主题路由模板</li>
              <li>需要图片素材时 先在附件上传 再把返回的 URL 写进页面</li>
              <li>页面高度会随内容自动撑开 请勿给 body 设置固定高度</li>
            </ul>
          </div>
        )}
      </div>

      {/* 状态栏 */}
      <div className="flex h-6 shrink-0 items-center gap-4 bg-[#007acc] px-3 font-mono text-[11px] text-white/95">
        <span>HTML</span>
        <span className="hidden sm:inline">UTF-8</span>
        <span className="hidden sm:inline">空格: 2</span>
        <span className="ml-auto">{`行 ${pos.line}, 列 ${pos.column}`}</span>
      </div>
    </div>
  );
}
