'use client';

// components/admin/link/LinkEditor.tsx — 友链新建 / 编辑表单（含一键抓取站点信息）
import { useEffect, useState } from 'react';
import { Loader2, Save, Sparkles, X } from 'lucide-react';
import ImageInput from '@/components/admin/ImageInput';
import Toggle from '@/components/admin/Toggle';

export interface LinkEditorItem {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  groupId: string | null;
  order: number;
  status: string;
  backlinkScanUrl: string | null;
}

interface GroupOption {
  id: string;
  name: string;
}

interface Props {
  groups: GroupOption[];
  editing: LinkEditorItem | null;
  defaultGroupId?: string | null;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
  onCancel: () => void;
}

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function LinkEditor({
  groups,
  editing,
  defaultGroupId,
  onSaved,
  onError,
  onCancel,
}: Props) {
  const [form, setForm] = useState({
    name: '',
    url: '',
    logo: '',
    description: '',
    groupId: '',
    status: 'PUBLISHED',
    backlinkScanUrl: '',
  });
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);

  useEffect(() => {
    setForm({
      name: editing?.name ?? '',
      url: editing?.url ?? '',
      logo: editing?.logo ?? '',
      description: editing?.description ?? '',
      groupId: editing?.groupId ?? defaultGroupId ?? '',
      status: editing?.status ?? 'PUBLISHED',
      backlinkScanUrl: editing?.backlinkScanUrl ?? '',
    });
  }, [editing, defaultGroupId]);

  async function handleFetchMetadata() {
    if (!form.url.trim()) {
      onError('请先填写链接地址');
      return;
    }
    setFetching(true);
    try {
      const res = await fetch(`/api/links/metadata?url=${encodeURIComponent(form.url.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '抓取失败');
      setForm((prev) => ({
        ...prev,
        name: prev.name.trim() ? prev.name : data.name ?? '',
        description: prev.description.trim() ? prev.description : data.description ?? '',
        logo: prev.logo.trim() ? prev.logo : data.logo ?? '',
      }));
      onSaved('已填充站点信息');
    } catch (err) {
      onError((err as Error).message);
    }
    setFetching(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!form.name.trim() || !form.url.trim()) {
      onError('请填写名称与链接地址');
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        url: form.url.trim(),
        logo: form.logo || null,
        description: form.description || null,
        groupId: form.groupId || null,
        status: form.status,
        backlinkScanUrl: form.backlinkScanUrl || null,
      };
      const res = await fetch(editing ? `/api/links/${editing.id}` : '/api/links', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      onSaved(editing ? '友链已更新' : '友链已添加');
      if (!editing) {
        setForm({ name: '', url: '', logo: '', description: '', groupId: form.groupId, status: 'PUBLISHED', backlinkScanUrl: '' });
      }
    } catch (err) {
      onError((err as Error).message);
    }
    setSaving(false);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="anim-fade-in-up h-fit space-y-4 rounded-lg border border-line bg-bg p-4 sm:p-5 lg:sticky lg:top-20"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{editing ? '编辑友链' : '新建友链'}</h2>
        {editing && (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-fg-muted transition-all duration-200 hover:text-fg active:scale-95"
          >
            <X className="h-3.5 w-3.5" />
            取消编辑
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">链接 *</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="https://example.com"
            className={inputClass}
          />
          <button
            type="button"
            onClick={handleFetchMetadata}
            disabled={fetching}
            title="抓取站点标题、描述与图标"
            className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-3 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-60"
          >
            {fetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            抓取
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">名称 *</label>
        <input
          type="text"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          placeholder="站点名称"
          className={inputClass}
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">站点图标</label>
        <ImageInput value={form.logo} onChange={(v) => setForm((f) => ({ ...f, logo: v }))} placeholder="Logo URL 或上传" />
      </div>

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">描述</label>
        <textarea
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          placeholder="一句话介绍"
          rows={2}
          className={`${inputClass} resize-none`}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-sm text-fg-muted">分组</label>
          <select
            value={form.groupId}
            onChange={(e) => setForm((f) => ({ ...f, groupId: e.target.value }))}
            className={inputClass}
          >
            <option value="">未分组</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm text-fg-muted">反链检测页</label>
          <input
            type="text"
            value={form.backlinkScanUrl}
            onChange={(e) => setForm((f) => ({ ...f, backlinkScanUrl: e.target.value }))}
            placeholder="对方友链页（可选）"
            className={inputClass}
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded border border-line px-3.5 py-2.5 transition-all duration-200 hover:border-primary/40">
        <span className="text-sm">
          {form.status === 'PUBLISHED' ? '已发布' : '已隐藏'}
          <span className="ml-1.5 text-xs text-fg-muted">是否展示在前台</span>
        </span>
        <Toggle
          checked={form.status === 'PUBLISHED'}
          onChange={(v) => setForm((f) => ({ ...f, status: v ? 'PUBLISHED' : 'HIDDEN' }))}
          label="发布状态"
        />
      </label>

      <button
        type="submit"
        disabled={saving}
        className="liquid-btn liquid-btn-sm inline-flex w-full items-center justify-center gap-2 disabled:cursor-not-allowed"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        {saving ? '保存中' : editing ? '保存修改' : '添加友链'}
      </button>
    </form>
  );
}
