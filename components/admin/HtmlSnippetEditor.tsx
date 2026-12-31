'use client';

// components/admin/HtmlSnippetEditor.tsx — 后台「站点 → 代码注入」用的 HTML 片段编辑器
// 与页面 HTML 编辑器同一套 Monaco 内核，去掉页面专属的说明面板，外壳跟随控制台主题
import { useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';

loader.config({ paths: { vs: '/monaco/vs' } });

interface HtmlSnippetEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** 标题栏文案（一般为字段名） */
  title: string;
  /** 编辑区高度，默认 220px */
  height?: string;
  /** 只读（无更改设置权限时由父级传入） */
  readOnly?: boolean;
}

export default function HtmlSnippetEditor({
  value,
  onChange,
  title,
  height = '220px',
  readOnly = false,
}: HtmlSnippetEditorProps) {
  const [pos, setPos] = useState({ line: 1, column: 1 });

  const handleMount: OnMount = (editor) => {
    const sync = (p: { lineNumber: number; column: number } | null) =>
      setPos({ line: p?.lineNumber ?? 1, column: p?.column ?? 1 });
    sync(editor.getPosition());
    editor.onDidChangeCursorPosition((e) => sync(e.position));
  };

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-bg">
      {/* 标题栏：与页面 HTML 编辑器同款窗口样式 */}
      <div className="flex h-8 items-center gap-2 border-b border-line bg-bg-secondary px-3">
        <span className="flex items-center gap-[6px]">
          <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </span>
        <span className="flex-1 truncate font-mono text-[11px] text-fg-muted">{title}</span>
        <span className="font-mono text-[11px] text-fg-muted">HTML</span>
      </div>

      <Editor
        height={height}
        language="html"
        theme="vs"
        value={value}
        onChange={(next) => onChange(next ?? '')}
        onMount={handleMount}
        loading={
          <div className="flex h-full items-center justify-center text-xs text-fg-muted">编辑器加载中</div>
        }
        options={{
          readOnly,
          domReadOnly: readOnly,
          minimap: { enabled: false },
          fontSize: 13,
          lineHeight: 20,
          fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace',
          wordWrap: 'on',
          tabSize: 2,
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          automaticLayout: true,
          renderLineHighlight: 'all',
          autoClosingBrackets: 'always',
          formatOnPaste: true,
          padding: { top: 8, bottom: 8 },
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
          stickyScroll: { enabled: false },
          bracketPairColorization: { enabled: true },
          guides: { indentation: false },
          overviewRulerBorder: false,
        }}
      />

      {/* 状态栏：行列与总行数 */}
      <div className="flex h-6 items-center gap-4 border-t border-line bg-bg-secondary px-3 font-mono text-[11px] text-fg-muted">
        <span>HTML</span>
        <span className="hidden sm:inline">空格: 2</span>
        <span className="ml-auto">
          行 {pos.line}, 列 {pos.column} · 共 {value ? value.split('\n').length : 0} 行
        </span>
      </div>
    </div>
  );
}
