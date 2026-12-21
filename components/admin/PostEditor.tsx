// components/admin/PostEditor.tsx — 文章编辑器（新建/编辑共用 支持预览与封面上传）

'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CalendarClock,
  FolderOpen,
  Inbox,
  Loader2,
  Save,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import { ScheduleTimePicker } from './ScheduleTimePicker';
import { api, pickList, slugify } from '@/components/admin/utils';
import { uploadFile } from '@/lib/upload/client';
import MomarkEditor from '@/components/admin/MomarkEditor';
import Select from '@/components/admin/Select';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import AttachmentPicker from '@/components/shared/AttachmentPicker';

export interface PostEditorInitial {
  title: string;
  slug: string;
  summary: string;
  content: string;
  coverImage: string;
  status: string;
  isTop: boolean;
  allowComment: boolean;
  categoryId: string | null;
  tags: string[];
  /** 定时发布时间（ISO），仅 status=SCHEDULED 时存在 */
  scheduledAt?: string | null;
}

interface CategoryItem {
  id: string;
  name: string;
}

const INPUT_CLS =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-blue-500/20';

// ISO 时间 → datetime-local 输入框格式（本地时区）
function toLocalDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-fg-muted">{label}</label>
      {children}
    </div>
  );
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 active:scale-95 ${
        checked ? 'bg-primary' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

type PostEditorProps = {
  mode: 'create' | 'edit';
  postId?: string;
  initial?: PostEditorInitial | null;
  /** 保存接口基础路径：后台默认 /api/posts，个人中心传 /api/uc/posts */
  apiBase?: string;
  /** 返回列表地址，同时作为保存后的跳转前缀 */
  listHref?: string;
  /** 顶部操作按钮挂载节点 ID */
  headerSlotId?: string;
  /** 是否拥有直接发布权限：false 时只能保存草稿或提交审核 */
  canPublish?: boolean;
};

export default function PostEditor(props: PostEditorProps) {
  return (
    <ToastProvider>
      <PostEditorInner {...props} />
    </ToastProvider>
  );
}

function PostEditorInner({
  mode,
  postId,
  initial,
  apiBase = '/api/posts',
  listHref = '/console/posts',
  headerSlotId = 'console-header-actions',
  canPublish = true,
}: PostEditorProps) {
  const toast = useToast();
  const router = useRouter();
  const notFound = mode === 'edit' && !initial;
  // 已发布文章需要发布权限才能修改：无权限时给出只读提示
  const publishedLocked = mode === 'edit' && initial?.status === 'PUBLISHED' && !canPublish;
  // 无发布权限时走个人中心接口（支持提交审核状态）
  const saveApiBase = canPublish ? apiBase : '/api/uc/posts';

  // 顶部操作按钮渲染到控制台 / 个人中心 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById(headerSlotId));
  }, [headerSlotId]);

  // 设置抽屉
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsClosing, setSettingsClosing] = useState(false);
  const settingsTimer = useRef<number | null>(null);

  function closeSettings() {
    if (settingsClosing) return;
    setSettingsClosing(true);
    settingsTimer.current = window.setTimeout(() => {
      setSettingsOpen(false);
      setSettingsClosing(false);
    }, 180);
  }

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSettings();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  useEffect(
    () => () => {
      if (settingsTimer.current) window.clearTimeout(settingsTimer.current);
    },
    []
  );

  // 抽屉打开期间刷新定时时间的最小值 保证当天不能选到早于当前的时分
  useEffect(() => {
    if (!settingsOpen) return;
    const refresh = () => setNowMin(toLocalDateTime(new Date(Date.now() + 60_000).toISOString()));
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(timer);
  }, [settingsOpen]);

  const [title, setTitle] = useState(initial?.title ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [summary, setSummary] = useState(initial?.summary ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [coverImage, setCoverImage] = useState(initial?.coverImage ?? '');
  const [status, setStatus] = useState(initial?.status ?? 'DRAFT');
  const [isTop, setIsTop] = useState(initial?.isTop ?? false);
  const [allowComment, setAllowComment] = useState(initial?.allowComment ?? true);
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? '');
  const [tags, setTags] = useState<string[]>(initial?.tags ?? []);
  const [availableTags, setAvailableTags] = useState<{ name: string; count: number }[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [slugTouched, setSlugTouched] = useState(mode === 'edit');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  // 附件选择器（封面从附件库挑选）
  const [pickerOpen, setPickerOpen] = useState(false);
  // 定时发布时间（datetime-local 格式）
  const [scheduledAt, setScheduledAt] = useState(toLocalDateTime(initial?.scheduledAt));
  // datetime-local 的最小可选时间（当前时间 +1 分钟），抽屉打开期间定时刷新
  const [nowMin, setNowMin] = useState(() => toLocalDateTime(new Date(Date.now() + 60_000).toISOString()));
  // 当前进行中的操作：保存与发布各自独立转圈，互不影响
  const [pendingAction, setPendingAction] = useState<'save' | 'publish' | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // 上次保存后的内容快照（用于判断是否有修改）
  const lastSavedRef = useRef<string | null>(null);

  function buildSnapshot(overrideStatus?: string) {
    return JSON.stringify([
      title.trim(),
      slug.trim(),
      summary.trim(),
      content,
      coverImage.trim(),
      overrideStatus ?? status,
      isTop,
      allowComment,
      categoryId,
      tags,
    ]);
  }

  // 初始化稳定后（编辑器加载、slug 自动生成完成）记录初始快照
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (lastSavedRef.current === null) lastSavedRef.current = buildSnapshot();
    }, 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, slug, summary, content, coverImage, status, isTop, allowComment, categoryId, tags]);

  // 未手动改过 slug 时根据标题自动生成
  useEffect(() => {
    if (!slugTouched) setSlug(slugify(title));
  }, [title, slugTouched]);

  // 加载分类下拉
  useEffect(() => {
    api('/api/categories')
      .then((d) => setCategories(pickList<CategoryItem>(d)))
      .catch(() => {});
  }, []);

  // 加载已有标签，按站点使用次数降序作为热门推荐
  useEffect(() => {
    api('/api/tags')
      .then((d) => {
        const list = pickList<{ name: string; _count?: { posts?: number } }>(d);
        setAvailableTags(
          list
            .map((t) => ({ name: t.name, count: t._count?.posts ?? 0 }))
            .filter((t) => t.name)
            .sort((a, b) => b.count - a.count)
        );
      })
      .catch(() => {});
  }, []);

  function commitTags(raw: string) {
    // 支持 # 分隔（如 #标签1#标签2），兼容逗号
    const parts = raw.split(/[#,，]+/).map((s) => s.trim()).filter(Boolean);
    setTagInput('');
    if (parts.length) setTags((prev) => Array.from(new Set([...prev, ...parts])));
  }

  // 输入以 # 结尾且前面有内容时立即转成标签并清空（如输入 #标签#）
  function onTagInputChange(raw: string) {
    setTagInput(raw);
    if (!raw.endsWith('#')) return;
    const parts = raw
      .slice(0, -1)
      .split(/[#,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    // 只输入了 # 或空内容时保留输入框，避免 # 一输入就消失
    if (!parts.length) return;
    setTagInput('');
    setTags((prev) => Array.from(new Set([...prev, ...parts])));
  }

  function onTagKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitTags(tagInput);
    } else if (e.key === 'Backspace' && !tagInput) {
      setTags((prev) => prev.slice(0, -1));
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || uploading) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const data = await uploadFile(file, { onProgress: setUploadProgress });
      setCoverImage(data.url);
    } catch (err) {
      toast(err instanceof Error ? err.message : '图片上传失败 请重试', 'error');
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  /** 保存：存草稿；发布：保存并公开；无发布权限时「发布」按钮变为提交审核 */
  async function handleSubmit(action: 'save' | 'publish') {
    if (pendingAction) return;
    const submitForReview = action === 'publish' && !canPublish;
    const scheduleTarget = canPublish && scheduledAt ? new Date(scheduledAt) : null;
    const validSchedule =
      !!scheduleTarget && !Number.isNaN(scheduleTarget.getTime()) && scheduleTarget.getTime() > Date.now();
    // 设置了未来的定时时间 → 点「发布」按定时发布处理（已发布文章不支持定时）
    const isSchedule = action === 'publish' && canPublish && validSchedule && status !== 'PUBLISHED';
    const isPublish = action === 'publish' && canPublish && !isSchedule;
    if (action === 'publish' && !title.trim()) {
      toast('请输入文章标题', 'error');
      return;
    }
    const scheduleTime = isSchedule ? scheduleTarget : null;
    // 保存沿用当前发布状态（含定时发布）；已发布文章保存后标记「已更新」，发布时清除
    const nextStatus = submitForReview
      ? 'PENDING_REVIEW'
      : isPublish
        ? 'PUBLISHED'
        : isSchedule
          ? 'SCHEDULED'
          : status === 'PUBLISHED'
            ? 'PUBLISHED'
            : status === 'SCHEDULED' && canPublish
              ? 'SCHEDULED'
              : 'DRAFT';
    // 内容没有变化时不执行保存（快照未就绪时放行；定时发布是独立动作，不做去重）
    if (
      action === 'save' &&
      lastSavedRef.current !== null &&
      lastSavedRef.current === buildSnapshot(nextStatus)
    ) {
      toast('内容没有变化 无需保存');
      return;
    }
    setPendingAction(action);
    const body = {
      title: title.trim(),
      slug: slug.trim() || slugify(title) || `untitled-${Date.now().toString(36)}`,
      summary: summary.trim(),
      content,
      coverImage: coverImage.trim(),
      status: nextStatus,
      // 定时发布提交目标时间；保存定时文章时不传，沿用服务端已存的时间
      publishedAt: scheduleTime ? scheduleTime.toISOString() : undefined,
      // 已发布文章执行保存（非发布）→ 标记已更新；发布 → 清除
      markPending: !isPublish && nextStatus === 'PUBLISHED',
      isTop: canPublish ? isTop : false,
      allowComment,
      categoryId: categoryId || null,
      tags,
    };
    try {
      if (mode === 'create') {
        const created = await api<{ id?: string }>(saveApiBase, {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (isPublish) {
          toast('文章已发布');
          router.push(listHref);
        } else if (isSchedule) {
          toast(`已设为定时发布 ${scheduledAt.replace('T', ' ')}`);
          router.push(listHref);
        } else if (submitForReview) {
          toast('已提交审核 等待管理员审核');
          router.push(listHref);
        } else if (created?.id) {
          toast('草稿已保存');
          router.replace(`${listHref}/${created.id}/edit`);
        } else {
          toast('草稿已保存');
          router.push(listHref);
        }
      } else {
        await api(`${saveApiBase}/${postId}`, { method: 'PUT', body: JSON.stringify(body) });
        setStatus(nextStatus);
        // 手动发布后清除本地定时时间（服务端已重置为当前时间）
        if (isPublish || submitForReview) setScheduledAt('');
        lastSavedRef.current = buildSnapshot(nextStatus);
        toast(
          submitForReview
            ? '已提交审核 等待管理员审核'
            : isPublish
              ? '文章已发布'
              : isSchedule
                ? `已设为定时发布 ${scheduledAt.replace('T', ' ')}`
                : '草稿已保存'
        );
        if (isPublish || isSchedule || submitForReview) router.push(listHref);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败 请重试', 'error');
    } finally {
      setPendingAction(null);
    }
  }

  // 设置了未来的定时时间时 顶部发布按钮语义变为定时发布（已发布文章除外）
  const publishAsSchedule = (() => {
    if (!scheduledAt || status === 'PUBLISHED') return false;
    const t = new Date(scheduledAt).getTime();
    return !Number.isNaN(t) && t > Date.now();
  })();

  // 定时时间快捷选项（一小时后 / 今晚 20:00 / 明早 09:00，早于当前时间的自动隐藏）
  const schedulePresets = (() => {
    const now = new Date();
    const at = (d: Date) => toLocalDateTime(d.toISOString());
    const inHour = new Date(now.getTime() + 3600_000);
    const tonight = new Date(now);
    tonight.setHours(20, 0, 0, 0);
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    return [
      { label: '一小时后', value: at(inHour) },
      { label: '今晚 20:00', value: at(tonight) },
      { label: '明早 09:00', value: at(tomorrow) },
    ].filter((p) => p.value >= nowMin);
  })();

  if (notFound || publishedLocked) {
    return (
      <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-12 text-center">
        <Inbox className="mx-auto h-10 w-10 text-slate-300" strokeWidth={1.5} />
        <p className="mt-3 text-sm text-fg-muted">
          {notFound ? '文章不存在或加载失败' : '已发布文章需要发布权限才能修改 请联系管理员'}
        </p>
        <Link
          href={listHref}
          className="liquid-btn liquid-btn-sm mt-4 inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="h-4 w-4" />
          返回文章列表
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {headerSlot &&
        createPortal(
          <div className="flex items-center gap-2">
            <Link
              href={listHref}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-line px-3 text-sm leading-none text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">返回列表</span>
            </Link>
            <button
              type="button"
              onClick={() => handleSubmit('save')}
              disabled={pendingAction !== null}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-line px-3 text-sm leading-none transition-all duration-200 hover:border-primary hover:text-primary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pendingAction === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span className="hidden sm:inline">保存</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-line px-3 text-sm leading-none transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden sm:inline">设置</span>
            </button>
            <button
              type="button"
              onClick={() => handleSubmit('publish')}
              disabled={pendingAction !== null}
              title={publishAsSchedule ? `按定时时间发布 ${scheduledAt.replace('T', ' ')}` : undefined}
              className={
                publishAsSchedule
                  ? 'inline-flex h-8 items-center justify-center gap-1.5 rounded border border-amber-300 px-3 text-sm font-medium leading-none text-amber-600 transition-all duration-200 hover:bg-amber-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60'
                  : 'liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed'
              }
            >
              {pendingAction === 'publish' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : publishAsSchedule ? (
                <CalendarClock className="h-4 w-4" />
              ) : null}
              {publishAsSchedule ? '定时发布' : canPublish ? '发布' : '提交审核'}
            </button>
          </div>,
          headerSlot
        )}

      <div className="anim-fade-in-up flex min-h-0 min-w-0 flex-1 flex-col" style={{ animationDelay: '0.1s' }}>
        <MomarkEditor value={content} onChange={setContent} onSave={() => handleSubmit('save')} fill />
      </div>

      {settingsOpen &&
        createPortal(
          <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="文章设置">
          <div
            className={`absolute inset-0 bg-black/30 ${settingsClosing ? 'anim-fade-out' : 'anim-fade-in'}`}
            onClick={closeSettings}
          />
          <div
            className={`absolute right-0 top-0 flex h-full w-[400px] max-w-[92vw] flex-col border-l border-line bg-bg shadow-2xl ${
              settingsClosing ? 'anim-slide-out-right' : 'anim-slide-in-right'
            }`}
          >
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
              <span className="text-sm font-semibold">文章设置</span>
              <button
                type="button"
                onClick={closeSettings}
                aria-label="关闭设置"
                className="inline-flex h-8 w-8 items-center justify-center rounded text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <section className="space-y-4 rounded-lg border border-line bg-bg p-4">
            <Field label="标题">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入文章标题"
                className={`${INPUT_CLS} text-base font-semibold`}
              />
            </Field>
            <Field label="别名 slug">
              <input
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value);
                  setSlugTouched(true);
                }}
                placeholder="自动根据标题生成"
                className={`${INPUT_CLS} font-mono`}
              />
            </Field>
            <Field label="分类">
              <Select
                value={categoryId}
                onChange={setCategoryId}
                options={[
                  { value: '', label: '未分类' },
                  ...categories.map((c) => ({ value: c.id, label: c.name })),
                ]}
                ariaLabel="分类"
                className="w-full"
              />
            </Field>
            <Field label="标签">
              {/* chip 与输入框内联流式排列 多人输入时自动换行 */}
              <div className="flex flex-wrap items-center gap-1.5 rounded border border-line bg-bg p-2 transition-colors duration-200 focus-within:border-primary">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="anim-scale-in inline-flex items-center gap-0.5 rounded bg-blue-50 py-0.5 pl-1.5 pr-1 text-xs text-blue-600"
                  >
                    {t}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((x) => x !== t))}
                      aria-label={`移除标签 ${t}`}
                      className="transition-transform duration-200 hover:scale-125 active:scale-90"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <input
                  value={tagInput}
                  onChange={(e) => onTagInputChange(e.target.value)}
                  onKeyDown={onTagKeyDown}
                  onBlur={() => commitTags(tagInput)}
                  placeholder={tags.length > 0 ? '' : '例如：#技术分享#项目案例'}
                  className="min-w-[60px] flex-1 basis-0 bg-transparent text-sm outline-none placeholder:text-slate-400"
                />
              </div>
              <p className="mt-1.5 text-xs text-fg-muted">使用 # 符号分隔多个标签 例如：#标签1#标签2#标签3</p>
              {availableTags.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-fg-muted">热门标签</span>
                  {availableTags
                    .filter((t) => !tags.includes(t.name))
                    .slice(0, 10)
                    .map((t) => (
                      <button
                        key={t.name}
                        type="button"
                        title={`已用于 ${t.count} 篇文章`}
                        onClick={() => {
                          setTags((prev) => Array.from(new Set([...prev, t.name])));
                          setTagInput('');
                        }}
                        className="rounded border border-line px-2 py-0.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                      >
                        #{t.name}
                      </button>
                    ))}
                </div>
              )}
            </Field>
          </section>

          <section className="space-y-4 rounded-lg border border-line bg-bg p-4">
            <Field label="封面图片">
              <div className="flex gap-2">
                <input
                  value={coverImage}
                  onChange={(e) => setCoverImage(e.target.value)}
                  placeholder="图片 URL 或上传"
                  className={INPUT_CLS}
                />
                <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95">
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {uploading ? `${uploadProgress}%` : '上传'}
                  <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
                </label>
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
                >
                  <FolderOpen className="h-4 w-4" />
                  从附件库选择
                </button>
              </div>
              {coverImage && (
                <div className="anim-scale-in relative mt-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={coverImage} alt="封面预览" className="h-28 w-full rounded border border-line object-cover" />
                  <button
                    type="button"
                    onClick={() => setCoverImage('')}
                    aria-label="移除封面"
                    className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white transition-transform duration-200 hover:scale-110 active:scale-90"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </Field>
            <Field label="摘要">
              <textarea
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                rows={3}
                placeholder="显示在列表页的简介"
                className={`${INPUT_CLS} resize-y`}
              />
            </Field>
          </section>

          <section className="space-y-3 rounded-lg border border-line bg-bg p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-fg-muted">开启评论</span>
              <Switch checked={allowComment} onChange={setAllowComment} />
            </div>
            {canPublish && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-fg-muted">置顶文章</span>
                <Switch checked={isTop} onChange={setIsTop} />
              </div>
            )}
          </section>

          {canPublish && (
          <section className="space-y-3 rounded-lg border border-line bg-bg p-4">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-600" />
              <span className="text-sm font-medium">定时发布</span>
              {status === 'SCHEDULED' && (
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-600">当前已定时</span>
              )}
            </div>
            {status === 'PUBLISHED' ? (
              // 已发布文章不支持再定时发布
              <p className="anim-fade-in flex items-center gap-1.5 rounded-md bg-bg-secondary/70 px-2.5 py-2 text-xs text-fg-muted">
                <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                文章已发布 无需定时发布
              </p>
            ) : (
              <>
            <p className="text-xs text-fg-muted">
              填写时间后点顶部「发布」即按定时发布 到点由系统自动发布 需要先填写标题
            </p>
            <div className="group">
              <ScheduleTimePicker
                value={scheduledAt}
                min={nowMin}
                onChange={(value) => {
                  // 当天选择早于当前时分时自动抬到当前时间
                  if (value && value < nowMin) {
                    setScheduledAt(nowMin);
                    toast('定时时间不能早于当前时间 已调整到当前时间', 'error');
                    return;
                  }
                  setScheduledAt(value);
                }}
                onClear={() => setScheduledAt('')}
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {schedulePresets.map((preset) => {
                  const active = scheduledAt === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setScheduledAt(preset.value)}
                      className={`anim-fade-in rounded-full border px-2.5 py-1 text-[11px] transition-all duration-200 active:scale-95 ${
                        active
                          ? 'border-amber-300 bg-amber-50 text-amber-600'
                          : 'border-line text-fg-muted hover:border-primary hover:text-primary'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                {scheduledAt && (
                  <button
                    type="button"
                    onClick={() => setScheduledAt('')}
                    title="清除定时时间"
                    className="anim-scale-in ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2.5 py-1 text-[11px] text-fg-muted transition-all duration-200 hover:border-red-400 hover:bg-red-50 hover:text-red-500 active:scale-95"
                  >
                    <X className="h-3 w-3" />
                    清除
                  </button>
                )}
              </div>
              {scheduledAt && (
                <p className="anim-fade-in mt-2 flex items-center gap-1.5 rounded-md bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-700">
                  <CalendarClock className="h-3.5 w-3.5" />
                  将于 {scheduledAt.replace('T', ' ')} 自动发布
                </p>
              )}
            </div>
              </>
            )}
          </section>
          )}
            </div>
          </div>
        </div>,
          document.body
        )}

      {/* 封面选择：复用统一附件选择器（仅列正常状态的附件） */}
      <AttachmentPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="选择封面图片"
        onSelect={(url) => {
          setCoverImage(url);
          toast('已设为封面');
        }}
      />
    </div>
  );
}
