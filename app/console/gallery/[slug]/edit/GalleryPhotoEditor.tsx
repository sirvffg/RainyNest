'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ArrowLeft, Camera, ImagePlus, Images, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import ImageInput from '@/components/admin/ImageInput';
import Modal, { ConfirmDialog } from '@/components/admin/Modal';
import { uploadFile } from '@/lib/upload/client';

interface GalleryDetail {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  coverImage?: string | null;
  status: string;
  photos: PhotoRow[];
}

interface PhotoRow {
  url: string;
  title: string;
  width: string;
  height: string;
}

const emptyPhoto: PhotoRow = { url: '', title: '', width: '', height: '' };

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

/** 读取图片原始尺寸 读取失败则留空 前台按图片自身比例展示 */
function probeImageSize(url: string): Promise<{ width: string; height: string }> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () =>
      resolve({
        width: img.naturalWidth ? String(img.naturalWidth) : '',
        height: img.naturalHeight ? String(img.naturalHeight) : '',
      });
    img.onerror = () => resolve({ width: '', height: '' });
    img.src = url;
  });
}

export default function GalleryPhotoEditor({ slug }: { slug: string }) {
  return (
    <ToastProvider>
      <Editor slug={slug} />
    </ToastProvider>
  );
}

function Editor({ slug }: { slug: string }) {
  const toast = useToast();
  const [gallery, setGallery] = useState<GalleryDetail | null>(null);
  const [photos, setPhotos] = useState<PhotoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addUrl, setAddUrl] = useState('');
  const [addTitle, setAddTitle] = useState('');
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [editPhoto, setEditPhoto] = useState<PhotoRow>(emptyPhoto);
  const [deleteIndex, setDeleteIndex] = useState<number | null>(null);
  // 拖拽上传：高亮区域与进度
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  // 串行队列：增删改立即自动保存，避免并发请求互相覆盖
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  // 最新照片列表 供异步读取尺寸后追加使用
  const photosRef = useRef<PhotoRow[]>([]);
  // 顶部按钮渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/gallery');
      const data = await res.json();
      const item = (data.list ?? []).find((g: { slug: string }) => g.slug === slug);
      if (!item) {
        setNotFound(true);
        return;
      }
      const detail = await (await fetch(`/api/gallery/${item.id}`)).json();
      setGallery({
        id: item.id,
        title: detail.title ?? '',
        slug: detail.slug ?? slug,
        description: detail.description ?? '',
        coverImage: detail.coverImage ?? '',
        status: detail.status ?? 'PUBLISHED',
        photos: [],
      });
      const rows = (detail.photos ?? []).map((p: { url?: string; title?: string | null; width?: number | null; height?: number | null }) => ({
        url: p.url ?? '',
        title: p.title ?? '',
        width: p.width != null ? String(p.width) : '',
        height: p.height != null ? String(p.height) : '',
      }));
      photosRef.current = rows;
      setPhotos(rows);
    } catch {
      toast('加载相册失败', 'error');
    }
    setLoading(false);
  }, [slug, toast]);

  useEffect(() => {
    load();
  }, [load]);

  // 照片变更后立即落库（封面随首图自动更新由服务端处理）
  function persist(next: PhotoRow[]) {
    photosRef.current = next;
    setPhotos(next);
    const galleryId = gallery?.id;
    if (!galleryId) return;
    const coverImage = gallery?.coverImage ?? '';
    setSaving(true);
    saveChain.current = saveChain.current
      .then(async () => {
        const res = await fetch(`/api/gallery/${galleryId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            coverImage,
            photos: next
              .filter((p) => p.url.trim())
              .map((p) => ({
                url: p.url,
                title: p.title || undefined,
                width: p.width ? Number(p.width) : undefined,
                height: p.height ? Number(p.height) : undefined,
              })),
          }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        setGallery((g) => (g ? { ...g, coverImage: data.coverImage ?? g.coverImage } : g));
      })
      .catch(() => toast('自动保存失败 请稍后重试', 'error'))
      .finally(() => setSaving(false));
  }

  function handleAdd() {
    const url = addUrl.trim();
    if (!url) return;
    setAddUrl('');
    setAddTitle('');
    setAddOpen(false);
    // 自动读取图片尺寸 供前台瀑布流占位用
    probeImageSize(url).then((size) => {
      persist([...photosRef.current, { url, title: addTitle.trim(), ...size }]);
    });
  }

  function openEdit(index: number) {
    setEditIndex(index);
    setEditPhoto({ ...photos[index] });
  }

  // 拖拽上传：拖进来的图片走统一上传接口，传完即时入库
  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    if (uploading) return;
    const files = Array.from(e.dataTransfer.files).filter((f) => !f.type || f.type.startsWith('image/'));
    if (files.length === 0) {
      toast('仅支持图片文件', 'error');
      return;
    }
    setUploading({ done: 0, total: files.length });
    const added: PhotoRow[] = [];
    for (const file of files) {
      try {
        const data = await uploadFile(file, {
          scene: 'gallery',
          folder: gallery?.title ?? '',
          disableChunk: true,
        });
        const size =
          data.width && data.height
            ? { width: String(data.width), height: String(data.height) }
            : await probeImageSize(data.url);
        added.push({ url: data.url, title: '', ...size });
      } catch (err) {
        toast(err instanceof Error ? err.message : '上传失败 请稍后重试', 'error');
      }
      setUploading((u) => (u ? { ...u, done: u.done + 1 } : u));
    }
    if (added.length > 0) {
      persist([...photosRef.current, ...added]);
      setAddOpen(false);
    }
    setUploading(null);
  }

  function handleEditSave() {
    if (editIndex === null) return;
    const next = photos.map((p, i) =>
      i === editIndex ? { ...editPhoto, url: p.url, title: editPhoto.title.trim() } : p
    );
    setEditIndex(null);
    persist(next);
  }

  function handleDelete() {
    if (deleteIndex === null) return;
    const next = photos.filter((_, i) => i !== deleteIndex);
    setDeleteIndex(null);
    persist(next);
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-8 w-40" />
        <div className="skeleton h-24 w-full" />
        <div className="skeleton h-24 w-full" />
      </div>
    );
  }

  if (notFound || !gallery) {
    return (
      <div className="anim-fade-in rounded-lg border border-dashed border-line px-6 py-16 text-center text-fg-muted">
        <Camera className="mx-auto h-10 w-10 text-fg-muted/40" strokeWidth={1.5} />
        <p className="mt-3 text-sm">未找到该相册</p>
        <Link
          href="/console/gallery"
          className="mt-4 inline-flex items-center gap-1.5 rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
        >
          <ArrowLeft className="h-4 w-4" />
          返回相册列表
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {headerSlot &&
        createPortal(
          <>
            <Link
              href="/console/gallery"
              className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-2 text-sm transition-all duration-200 hover:border-primary hover:text-primary active:scale-95"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">返回列表</span>
            </Link>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-2"
            >
              <Plus className="h-4 w-4" />
              添加图片
            </button>
          </>,
          headerSlot
        )}

      {/* 相册网格 */}
      <div
        className={`relative rounded-lg border bg-bg p-4 sm:p-5 anim-fade-in-up transition-colors duration-200 ${
          dragActive ? 'border-primary bg-primary/5' : 'border-line'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragActive(false);
        }}
        onDrop={handleDrop}
      >
        <div className="mb-3 flex items-center justify-between text-xs text-fg-muted">
          <span>共 {photos.length} 张照片</span>
          <span className="inline-flex items-center gap-1">
            {uploading ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                上传中 {uploading.done}/{uploading.total}
              </>
            ) : saving ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                保存中
              </>
            ) : (
              '已自动保存'
            )}
          </span>
        </div>
        {dragActive && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-primary/10 text-sm font-medium text-primary">
            <ImagePlus className="mr-1.5 h-4 w-4" />
            松开即可上传到本相册
          </div>
        )}
        {photos.length === 0 ? (
          <div className="rounded border border-dashed border-line px-4 py-14 text-center">
            <Images className="mx-auto h-8 w-8 text-fg-muted/40" strokeWidth={1.5} />
            <p className="mt-2 text-sm text-fg-muted">暂无照片 点击右上角添加图片 或直接拖拽图片到这里</p>
          </div>
        ) : (
          <div className="stagger grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
            {photos.map((photo, i) => (
              <div
                key={i}
                className="group relative overflow-hidden rounded-lg border border-line bg-bg-secondary anim-fade-in transition-all duration-300 hover:border-primary/40 hover:shadow-md"
              >
                <button type="button" onClick={() => openEdit(i)} className="block aspect-square w-full" title="编辑信息">
                  {photo.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photo.url}
                      alt={photo.title || `照片 ${i + 1}`}
                      className="h-full w-full object-cover transition-transform duration-500 ease-smooth group-hover:scale-105"
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center">
                      <Images className="h-5 w-5 text-fg-muted/40" />
                    </span>
                  )}
                </button>
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-black/50 px-1.5 py-0.5 text-[11px] font-medium text-white">
                  {i + 1}
                </span>
                {/* 悬浮操作 */}
                <div className="absolute inset-x-1.5 bottom-1.5 flex justify-end gap-1 opacity-0 transition-all duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
                  <button
                    type="button"
                    title="编辑信息"
                    onClick={() => openEdit(i)}
                    className="rounded bg-white/90 p-1.5 text-fg shadow-sm transition-all duration-200 hover:text-primary active:scale-90"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="删除照片"
                    onClick={() => setDeleteIndex(i)}
                    className="rounded bg-white/90 p-1.5 text-fg shadow-sm transition-all duration-200 hover:text-red-500 active:scale-90"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {photo.title && (
                  <p className="truncate bg-bg px-2 py-1.5 text-xs text-fg-muted">{photo.title}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 添加图片浮窗 */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="添加图片"
        maxWidth="max-w-lg"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!addUrl.trim()}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-1.5 disabled:cursor-not-allowed"
            >
              <Plus className="h-4 w-4" />
              添加
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 拖拽上传区：只接受拖拽，点击选择仍走下方统一上传窗口 */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              setDragActive(false);
            }}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-8 text-center transition-all duration-200 ${
              dragActive ? 'border-primary bg-primary/5 text-primary' : 'border-line text-fg-muted'
            }`}
          >
            {uploading ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
                <p className="text-sm">上传中 {uploading.done}/{uploading.total}</p>
              </>
            ) : (
              <>
                <ImagePlus className="h-6 w-6 text-fg-muted/50" />
                <p className="text-sm">拖拽图片到这里 可直接上传 支持多张</p>
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">或从附件库 / 本地上传</label>
            <ImageInput value={addUrl} onChange={setAddUrl} scene="gallery" folder={gallery.title} />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">标题</label>
            <input
              type="text"
              value={addTitle}
              onChange={(e) => setAddTitle(e.target.value)}
              placeholder="可选 用于展示与描述"
              className={inputClass}
            />
          </div>
        </div>
      </Modal>

      {/* 照片信息浮窗 */}
      <Modal
        open={editIndex !== null}
        onClose={() => setEditIndex(null)}
        title="照片信息"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditIndex(null)}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
            >
              取消
            </button>
            <button type="button" onClick={handleEditSave} className="liquid-btn liquid-btn-sm">
              保存
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {editPhoto.url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={editPhoto.url}
              alt={editPhoto.title || '照片'}
              className="max-h-56 w-full rounded border border-line object-contain bg-bg-secondary"
            />
          )}
          <div className="space-y-1.5">
            <label className="text-sm text-fg-muted">标题</label>
            <input
              type="text"
              value={editPhoto.title}
              onChange={(e) => setEditPhoto((p) => ({ ...p, title: e.target.value }))}
              placeholder="照片标题"
              className={inputClass}
            />
          </div>
          {editPhoto.width && editPhoto.height && (
            <p className="text-xs text-fg-muted">
              尺寸 {editPhoto.width} × {editPhoto.height} px 已自动记录 用于前台瀑布流占位
            </p>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteIndex !== null}
        message={`确定删除第 ${deleteIndex === null ? '' : deleteIndex + 1} 张照片吗 删除后立即生效`}
        onCancel={() => setDeleteIndex(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
