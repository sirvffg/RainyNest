'use client';

// components/admin/link/SortDialog.tsx — 排序（分组排序 / 组内链接排序），拖拽或上下移动
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Loader2 } from 'lucide-react';
import Modal from '@/components/admin/Modal';

interface SortItem {
  id: string;
  name: string;
  meta?: string;
}

interface Props {
  open: boolean;
  title: string;
  type: 'links' | 'groups';
  items: SortItem[];
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

export default function SortDialog({ open, title, type, items, onClose, onSaved, onError }: Props) {
  const [list, setList] = useState<SortItem[]>(items);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setList(items);
  }, [open, items]);

  function move(id: string, offset: number) {
    setList((prev) => {
      const index = prev.findIndex((item) => item.id === id);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function handleDrop(targetId: string) {
    setOverId(null);
    const sourceId = dragId;
    setDragId(null);
    if (!sourceId || sourceId === targetId) return;
    setList((prev) => {
      const from = prev.findIndex((item) => item.id === sourceId);
      const to = prev.findIndex((item) => item.id === targetId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/links/sort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, ids: list.map((item) => item.id) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '排序保存失败');
      onSaved('排序已保存');
      onClose();
    } catch (err) {
      onError((err as Error).message);
    }
    setSaving(false);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="max-w-md"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95"
          >
            取消
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="liquid-btn liquid-btn-sm inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            保存排序
          </button>
        </div>
      }
    >
      {list.length === 0 ? (
        <p className="rounded border border-dashed border-line py-8 text-center text-sm text-fg-muted">
          暂无可排序的内容
        </p>
      ) : (
        <div className="stagger space-y-1.5">
          {list.map((item, index) => (
            <div
              key={item.id}
              draggable
              onDragStart={() => setDragId(item.id)}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              onDragOver={(e) => {
                if (dragId && dragId !== item.id) {
                  e.preventDefault();
                  setOverId(item.id);
                }
              }}
              onDragLeave={() => setOverId((cur) => (cur === item.id ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(item.id);
              }}
              className={`flex items-center gap-2 rounded border bg-bg px-2.5 py-2 text-sm transition-all duration-200 ${
                dragId === item.id ? 'opacity-40' : ''
              } ${overId === item.id ? 'border-primary border-dashed ring-2 ring-primary/30' : 'border-line'}`}
            >
              <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-fg-muted/50 active:cursor-grabbing" />
              <span className="w-5 shrink-0 text-xs text-fg-muted">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {item.meta && <span className="shrink-0 text-xs text-fg-muted">{item.meta}</span>}
              <span className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  title="上移"
                  disabled={index === 0}
                  onClick={() => move(item.id, -1)}
                  className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90 disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="下移"
                  disabled={index === list.length - 1}
                  onClick={() => move(item.id, 1)}
                  className="rounded p-1 text-fg-muted transition-all duration-200 hover:bg-bg-secondary hover:text-primary active:scale-90 disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
