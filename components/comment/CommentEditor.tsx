'use client';
// components/comment/CommentEditor.tsx — 评论富文本编辑器（TipTap）
// 输出 HTML，服务端渲染时统一走白名单清洗；图片只允许站内上传地址
import { forwardRef, useCallback, useEffect, useImperativeHandle, useReducer, useRef, useState } from 'react';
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
import { uploadFile } from '@/lib/upload/client';
import { LOTTIE_LIBRARIES, type LottieEmoji, type LottieEmojiLibrary } from '@/lib/comment/lottie-emojis';
import { LottieEmojiScope } from './LottieEmoji';

// 表情库列表：优先读后台配置（/api/emojis），失败或为空时退回内置清单
let emojiLibrariesPromise: Promise<LottieEmojiLibrary[]> | null = null;

function loadEmojiLibraries(): Promise<LottieEmojiLibrary[]> {
  if (!emojiLibrariesPromise) {
    emojiLibrariesPromise = fetch('/api/emojis')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { libraries?: LottieEmojiLibrary[] } | null) => {
        const list = Array.isArray(data?.libraries) ? data.libraries : [];
        return list.length > 0 ? list : LOTTIE_LIBRARIES;
      })
      .catch(() => LOTTIE_LIBRARIES);
  }
  return emojiLibrariesPromise;
}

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
  /** 提交时批量上传图片的进度：0-100，结束传 null */
  onUploadProgress?: (percent: number | null) => void;
}

export interface CommentEditorHandle {
  /** 提交前把待上传图片传上去并替换为站内地址，返回更新后的 HTML */
  flushPendingUploads: () => Promise<string>;
}

const BTN_CLS =
  'inline-flex h-8 w-8 items-center justify-center rounded text-fg-muted transition-all duration-150 hover:bg-bg hover:text-primary active:scale-90 md:h-7 md:w-7';
// 浮层定位：移动端固定为底部弹层（绝对定位 w-80 会溢出窄屏），md 起恢复锚定面板
const POPOVER_CLS =
  'anim-fade-in-up fixed inset-x-2 bottom-2 z-[130] rounded-lg border border-line bg-bg p-2 shadow-xl md:absolute md:inset-auto md:left-0 md:top-full md:mt-1 md:shadow-lg';

/** 从正文 HTML 中移除指定 blob 预览图（预览文件丢失时兜底） */
function stripBlobImage(html: string, blobUrl: string): string {
  const escaped = blobUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.replace(new RegExp(`<img[^>]*src="${escaped}"[^>]*>`, 'gi'), '');
}

/** 表情面板单元：默认只显示静态缩略图，鼠标悬停时才播放动画（GIF 直接换图，Lottie 懒加载） */
function LottieEmojiTile({ item, onPick }: { item: LottieEmoji; onPick: () => void }) {
  const [hover, setHover] = useState(false);
  const isImage = item.kind === 'image';
  const preview = item.thumb ?? (isImage ? item.src : undefined);
  return (
    <button
      type="button"
      title={item.label}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      onClick={onPick}
      className="flex h-12 w-12 items-center justify-center rounded transition-transform hover:scale-110 active:scale-95"
    >
      {hover && isImage ? (
        <img src={item.src} alt={item.label} className="h-10 w-10 object-contain" />
      ) : hover ? (
        <span
          className="rn-lottie-emoji"
          data-lottie={item.name}
          data-lottie-src={item.src}
          style={{ width: 40, height: 40 }}
        >
          <span className="rn-lottie-fallback">
            {item.thumb ? (
              <img src={item.thumb} alt={item.label} className="h-full w-full object-contain" />
            ) : (
              item.char || item.label.slice(0, 1)
            )}
          </span>
        </span>
      ) : preview ? (
        <img
          src={preview}
          alt={item.label}
          loading="lazy"
          decoding="async"
          className="h-10 w-10 object-contain"
        />
      ) : (
        <span className="text-2xl leading-none">{item.char || item.label.slice(0, 1)}</span>
      )}
    </button>
  );
}

const CommentEditor = forwardRef<CommentEditorHandle, CommentEditorProps>(function CommentEditor({
  value,
  onChange,
  placeholder = '写下你的评论...',
  maxLength = 5000,
  minHeight = 120,
  canUpload = false,
  uploadMaxSize = 5,
  enableEmoji = true,
  onError,
  onUploadProgress,
}, ref) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  // 待上传图片：blob 预览地址 → 原始文件，点击发表评论时才真正上传
  const pendingRef = useRef<Map<string, File>>(new Map());
  const [pendingCount, setPendingCount] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // 标签：static 为系统表情，其余为各动态表情库的库名
  const [emojiTab, setEmojiTab] = useState<string>('static');
  const [libraries, setLibraries] = useState<LottieEmojiLibrary[]>(LOTTIE_LIBRARIES);
  const activeLottieLibrary = libraries.find((lib) => lib.id === emojiTab) ?? null;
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

  // 表情库列表：后台可增删库，打开编辑器后异步刷新（失败保持内置清单）
  useEffect(() => {
    if (!enableEmoji) return;
    let alive = true;
    loadEmojiLibraries().then((list) => {
      if (alive) setLibraries(list);
    });
    return () => {
      alive = false;
    };
  }, [enableEmoji]);

  // 当前选中的库被后台删除或关闭时回到静态表情
  useEffect(() => {
    if (emojiTab !== 'static' && !libraries.some((lib) => lib.id === emojiTab)) {
      setEmojiTab('static');
    }
  }, [libraries, emojiTab]);

  // 点击表情面板外部关闭
  useEffect(() => {
    if (!emojiOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!emojiRef.current?.contains(e.target as Node)) setEmojiOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [emojiOpen]);

  // 选图只做本地预览：插入 blob 图片并暂存文件，点击「发表评论」时才上传
  function handleUpload(files: FileList | null) {
    if (!files?.length || !editor) return;
    for (const file of Array.from(files)) {
      if (!/^image\/(jpeg|png|gif|webp|avif)$/.test(file.type)) {
        onError?.('仅支持 JPEG / PNG / GIF / WebP / AVIF 图片');
        continue;
      }
      if (file.size > uploadMaxSize * 1024 * 1024) {
        onError?.(`图片不能超过 ${uploadMaxSize}MB`);
        continue;
      }
      const blobUrl = URL.createObjectURL(file);
      pendingRef.current.set(blobUrl, file);
      editor
        .chain()
        .focus()
        .setImage({ src: blobUrl, alt: file.name.replace(/\.[^.]+$/, '') })
        .run();
    }
    setPendingCount(pendingRef.current.size);
    if (fileRef.current) fileRef.current.value = '';
  }

  /** 提交前统一上传待加入的图片，并把正文中的 blob 地址替换成站内地址 */
  const flushPendingUploads = useCallback(async (): Promise<string> => {
    if (!editor) return value;
    let html = editor.getHTML();
    // 只认图片 src 里的 blob 预览地址，避免正文普通文字被误判
    const blobUrls = Array.from(
      new Set((html.match(/src="(blob:[^"]+)"/g) ?? []).map((m) => m.slice(5, -1)))
    );

    // 已被用户删掉的预览图不再上传，及时释放内存
    for (const url of Array.from(pendingRef.current.keys())) {
      if (!blobUrls.includes(url)) {
        pendingRef.current.delete(url);
        URL.revokeObjectURL(url);
      }
    }
    if (blobUrls.length === 0) {
      setPendingCount(0);
      return html;
    }

    setUploading(true);
    setUploadProgress(0);
    onUploadProgress?.(0);
    try {
      for (let i = 0; i < blobUrls.length; i += 1) {
        const blobUrl = blobUrls[i];
        const file = pendingRef.current.get(blobUrl);
        if (!file) {
          // 预览对应的文件已丢失，从正文剔除，避免把 blob 地址提交上去
          html = stripBlobImage(html, blobUrl);
          continue;
        }
        const data = await uploadFile(file, {
          endpoint: '/api/upload?scene=comment',
          onProgress: (percent) => {
            const overall = Math.round(((i + percent / 100) / blobUrls.length) * 100);
            setUploadProgress(overall);
            onUploadProgress?.(overall);
          },
        });
        html = html.split(blobUrl).join(data.url);
        pendingRef.current.delete(blobUrl);
        URL.revokeObjectURL(blobUrl);
      }
      // 同步编辑器与表单内容，避免提交后仍保留 blob 预览地址
      editor.commands.setContent(html, { emitUpdate: false });
      const finalHtml = editor.getHTML();
      onChangeRef.current(finalHtml, editor.getText());
      setPendingCount(0);
      return finalHtml;
    } catch (err) {
      // 已上传成功的图片先替换回正文，失败的那张保留本地预览便于重试
      if (html !== editor.getHTML()) {
        editor.commands.setContent(html, { emitUpdate: false });
        onChangeRef.current(editor.getHTML(), editor.getText());
      }
      setPendingCount(pendingRef.current.size);
      throw err;
    } finally {
      setUploading(false);
      onUploadProgress?.(null);
    }
  }, [editor, value, onUploadProgress]);

  useImperativeHandle(ref, () => ({ flushPendingUploads }), [flushPendingUploads]);

  // 卸载时释放还没上传的预览地址
  useEffect(() => {
    const pending = pendingRef.current;
    return () => {
      for (const url of pending.keys()) URL.revokeObjectURL(url);
      pending.clear();
    };
  }, []);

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
            <div className={`${POPOVER_CLS} flex items-center gap-1 md:w-64`}>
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
              <div className={`${POPOVER_CLS} md:w-80`}>
                <div className="mb-2 flex gap-1 overflow-x-auto md:flex-wrap md:overflow-visible">
                  {[{ id: 'static', label: '静态' }, ...libraries.map((lib) => ({ id: lib.id, label: lib.label }))].map(
                    (tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setEmojiTab(tab.id)}
                        className={`shrink-0 rounded px-2.5 py-1 text-xs transition-colors md:px-2 md:py-0.5 ${
                          emojiTab === tab.id ? 'bg-primary/10 text-primary' : 'text-fg-muted hover:bg-bg-secondary'
                        }`}
                      >
                        {tab.label}
                      </button>
                    )
                  )}
                </div>
                {emojiTab === 'static' ? (
                  <div className="grid max-h-44 min-h-0 grid-cols-8 justify-items-center gap-1 overflow-x-hidden overflow-y-auto md:max-h-40">
                    {COMMENT_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          editor?.chain().focus().insertContent(emoji).run();
                          setEmojiOpen(false);
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded text-lg leading-none transition-transform hover:scale-125 active:scale-90 md:h-7 md:w-7"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                ) : (
                  <LottieEmojiScope className="grid max-h-56 grid-cols-5 justify-items-center gap-1 overflow-x-hidden overflow-y-auto md:max-h-[13rem]">
                    {(activeLottieLibrary?.emojis ?? []).map((item) => (
                      <LottieEmojiTile
                        key={item.name}
                        item={item}
                        onPick={() => {
                          editor?.chain().focus().insertContent(`:${item.name}:`).run();
                          setEmojiOpen(false);
                        }}
                      />
                    ))}
                  </LottieEmojiScope>
                )}
                <p className="mt-1.5 text-[10px] text-fg-muted">
                  {activeLottieLibrary
                    ? `${activeLottieLibrary.label} Animated Emoji · ${activeLottieLibrary.license}`
                    : '系统表情 随系统字体渲染'}
                </p>
              </div>
            )}
          </div>
        )}

        {canUpload && (
          <>
            <button
              type="button"
              title={pendingCount > 0 ? '点击发表评论时自动上传' : '插入图片'}
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className={`${BTN_CLS} disabled:opacity-50`}
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            </button>
            {uploading && <span className="text-[11px] text-fg-muted">{uploadProgress}%</span>}
            {!uploading && pendingCount > 0 && (
              <span className="text-[11px] text-fg-muted">待上传 {pendingCount}</span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
              multiple
              hidden
              onChange={(e) => handleUpload(e.target.files)}
            />
          </>
        )}

        <span className="ml-auto text-[11px] text-fg-muted">支持富文本</span>
      </div>

      <EditorContent editor={editor} style={{ ['--rn-editor-min' as string]: `${minHeight}px` }} />
    </div>
  );
});

export default CommentEditor;
