'use client';
// components/comment/CommentEditor.tsx — 评论富文本编辑器（TipTap）
// 输出 HTML，服务端渲染时统一走白名单清洗；图片只允许站内上传地址
import { useEffect, useReducer, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TiptapImage from '@tiptap/extension-image';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Code,
  Quote,
  List,
  ListOrdered,
  SquareCode,
  Link2,
  Smile,
  ImagePlus,
  Loader2,
  Check,
  X,
} from 'lucide-react';
import { COMMENT_EMOJIS } from './utils';
import { LOTTIE_EMOJIS } from '@/lib/comment/lottie-emojis';
import { LottieEmojiScope } from './LottieEmoji';

export interface CommentEditorProps {
  value: string;
  onChange: (html: string, text: string) => void;
  placeholder?: string;
  maxLength?: number;
  minHeight?: number;
  canUpload?: boolean;
  uploadMaxSize?: number;
  enableEmoji?: boolean;
  onError?: (message: string) => void;
}

const BTN_CLS =
  'inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-all duration-150 hover:bg-bg hover:text-primary active:scale-90';

export default function CommentEditor({
  value,
  onChange,
  placeholder = '写下你的评论...',
  maxLength = 5000,
  minHeight = 120,
  canUpload = false,
  uploadMaxSize = 5,
  enableEmoji = true,
  onError,
}: CommentEditorProps) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [emojiTab, setEmojiTab] = useState<'static' | 'lottie'>('static');
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
        },
      }),
      Placeholder.configure({ placeholder }),
      TiptapImage.configure({
        inline: false,
        allowBase64: false,
        HTMLAttributes: { loading: 'lazy', referrerpolicy: 'no-referrer' },
      }),
    ],
    content: value || '',
    editorProps: {
      attributes: {
        class: 'comment-content comment-editor-content',
        'aria-label': '评论内容',
      },
    },
    onUpdate: ({ editor: instance }) => {
      const text = instance.getText();
      onChangeRef.current(instance.getHTML(), text);
      if (text.length > maxLength) onErrorRef.current?.(`评论内容不能超过 ${maxLength} 字`);
    },
  });

  // 外部清空或草稿恢复时同步内容
  useEffect(() => {
    if (!editor) return;
    if (value === editor.getHTML()) return;
    editor.commands.setContent(value || '', { emitUpdate: false });
  }, [value, editor]);

  // 选区变化时刷新工具栏激活态
  useEffect(() => {
    if (!editor) return;
    const handler = () => force();
    editor.on('transaction', handler);
    return () => {
      editor.off('transaction', handler);
    };
  }, [editor]);

  // 点击表情面板外部关闭
  useEffect(() => {
    if (!emojiOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!emojiRef.current?.contains(e.target as Node)) setEmojiOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [emojiOpen]);

  async function handleUpload(files: FileList | null) {
    if (!files?.length || !editor) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (!/^image\/(jpeg|png|gif|webp|avif)$/.test(file.type)) {
          onError?.('仅支持 JPEG / PNG / GIF / WebP / AVIF 图片');
          continue;
        }
        if (file.size > uploadMaxSize * 1024 * 1024) {
          onError?.(`图片不能超过 ${uploadMaxSize}MB`);
          continue;
        }
        const form = new FormData();
        form.append('file', file);
        const res = await fetch('/api/comments/upload', { method: 'POST', body: form });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          onError?.(data?.error || '图片上传失败');
          continue;
        }
        editor
          .chain()
          .focus()
          .setImage({ src: data.url as string, alt: file.name.replace(/\.[^.]+$/, '') })
          .run();
      }
    } catch {
      onError?.('图片上传失败 请稍后再试');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function applyLink() {
    if (!editor) return;
    const url = linkUrl.trim();
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const href = /^(https?:|mailto:|\/|#)/i.test(url) ? url : `https://${url}`;
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setLinkOpen(false);
  }

  const items = editor
    ? [
        { title: '加粗', icon: Bold, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
        { title: '斜体', icon: Italic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
        { title: '下划线', icon: Underline, active: editor.isActive('underline'), run: () => editor.chain().focus().toggleUnderline().run() },
        { title: '删除线', icon: Strikethrough, active: editor.isActive('strike'), run: () => editor.chain().focus().toggleStrike().run() },
        { title: '行内代码', icon: Code, active: editor.isActive('code'), run: () => editor.chain().focus().toggleCode().run() },
        { title: '引用', icon: Quote, active: editor.isActive('blockquote'), run: () => editor.chain().focus().toggleBlockquote().run() },
        { title: '无序列表', icon: List, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
        { title: '有序列表', icon: ListOrdered, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
        { title: '代码块', icon: SquareCode, active: editor.isActive('codeBlock'), run: () => editor.chain().focus().toggleCodeBlock().run() },
      ]
    : [];

  return (
    <div className="rounded border border-line bg-bg transition-all duration-200 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20">
      <div className="flex flex-wrap items-center gap-1 rounded-t border-b border-line bg-bg-secondary/60 px-2 py-1.5">
        {items.map(({ title, icon: Icon, active, run }) => (
          <button
            key={title}
            type="button"
            title={title}
            onClick={run}
            className={`${BTN_CLS} ${active ? 'bg-bg text-primary' : ''}`}
          >
            <Icon className="h-4 w-4" />
          </button>
        ))}

        <div className="relative">
          <button
            type="button"
            title="插入链接"
            onClick={() => {
              setLinkUrl(String(editor?.getAttributes('link').href || ''));
              setLinkOpen((v) => !v);
            }}
            className={`${BTN_CLS} ${editor?.isActive('link') ? 'bg-bg text-primary' : ''}`}
          >
            <Link2 className="h-4 w-4" />
          </button>
          {linkOpen && (
            <div className="anim-fade-in-up absolute left-0 top-full z-30 mt-1 flex w-64 items-center gap-1 rounded-lg border border-line bg-bg p-2 shadow-lg">
              <input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyLink();
                  }
                  if (e.key === 'Escape') setLinkOpen(false);
                }}
                placeholder="https://example.com"
                className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1 text-xs outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={applyLink}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-primary transition-colors hover:bg-primary/10"
                aria-label="应用链接"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLinkOpen(false)}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-muted transition-colors hover:bg-bg-secondary"
                aria-label="关闭链接输入"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {enableEmoji && (
          <div className="relative" ref={emojiRef}>
            <button
              type="button"
              title="表情"
              onClick={() => setEmojiOpen((v) => !v)}
              className={`${BTN_CLS} ${emojiOpen ? 'bg-bg text-primary' : ''}`}
            >
              <Smile className="h-4 w-4" />
            </button>
            {emojiOpen && (
              <div className="anim-fade-in-up absolute left-0 top-full z-30 mt-1 w-64 rounded-lg border border-line bg-bg p-2 shadow-lg">
                <div className="mb-2 flex gap-1">
                  {([['static', '静态'], ['lottie', '动态']] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setEmojiTab(key)}
                      className={`rounded px-2 py-0.5 text-xs transition-colors ${
                        emojiTab === key ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {emojiTab === 'static' ? (
                  <div className="grid max-h-40 grid-cols-10 gap-1 overflow-y-auto">
                    {COMMENT_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          editor?.chain().focus().insertContent(emoji).run();
                          setEmojiOpen(false);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-base transition-transform hover:scale-125"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                ) : (
                  <LottieEmojiScope className="grid max-h-44 grid-cols-6 gap-1 overflow-y-auto">
                    {LOTTIE_EMOJIS.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        title={item.label}
                        onClick={() => {
                          editor?.chain().focus().insertContent(`:${item.name}:`).run();
                          setEmojiOpen(false);
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded transition-transform hover:scale-110 active:scale-95"
                      >
                        <span className="rn-lottie-emoji" data-lottie={item.name}>
                          <span className="rn-lottie-fallback">{item.char}</span>
                        </span>
                      </button>
                    ))}
                  </LottieEmojiScope>
                )}
                <p className="mt-1.5 text-[10px] text-fg-muted">动态表情 Noto Animated Emoji · CC BY 4.0</p>
              </div>
            )}
          </div>
        )}

        {canUpload && (
          <>
            <button
              type="button"
              title="上传图片"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className={`${BTN_CLS} disabled:opacity-50`}
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
              multiple
              hidden
              onChange={(e) => void handleUpload(e.target.files)}
            />
          </>
        )}

        <span className="ml-auto text-[11px] text-fg-muted">支持富文本</span>
      </div>

      <EditorContent editor={editor} style={{ ['--rn-editor-min' as string]: `${minHeight}px` }} />
    </div>
  );
}
