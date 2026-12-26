'use client';

// components/admin/link/LinkForm.tsx — 友链表单（模态内使用，含一键抓取站点信息）
import { useEffect, useState } from 'react';
import { Link2, Loader2, Save, Sparkles } from 'lucide-react';
import ImageInput from '@/components/admin/ImageInput';
import Toggle from '@/components/admin/Toggle';
import Select from '@/components/admin/Select';

export interface LinkFormItem {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  contact?: string | null;
  groupId: string | null;
  order: number;
  status: string;
  /** 精选友链 */
  featured?: boolean;
  backlinkScanUrl: string | null;
  rssUrl: string | null;
}

interface GroupOption {
  id: string;
  name: string;
}

interface Props {
  groups: GroupOption[];
  editing: LinkFormItem | null;
  defaultGroupId?: string | null;
  onSaved: (message: string) => void;
  /** 抓取站点信息成功：只提示，不关闭弹窗 */
  onFetched?: (message: string) => void;
  onError: (message: string) => void;
}

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function LinkForm({ groups, editing, defaultGroupId, onSaved, onFetched, onError }: Props) {
  const [form, setForm] = useState({
    name: '',
    url: '',
    logo: '',
    description: '',
    contact: '',
    groupId: '',
    status: 'PUBLISHED',
    featured: false,
    backlinkScanUrl: '',
    rssUrl: '',
  });
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [discovering, setDiscovering] = useState(false);

  useEffect(() => {
    setForm({
      name: editing?.name ?? '',
      url: editing?.url ?? '',
      logo: editing?.logo ?? '',
      description: editing?.description ?? '',
      contact: editing?.contact ?? '',
      groupId: editing?.groupId ?? defaultGroupId ?? '',
      status: editing?.status ?? 'PUBLISHED',
      featured: editing?.featured ?? false,
      backlinkScanUrl: editing?.backlinkScanUrl ?? '',
      rssUrl: editing?.rssUrl ?? '',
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
      onFetched?.('已填充站点信息');
    } catch (err) {
      onError((err as Error).message);
    }
    setFetching(false);
  }

  /** 去对方站点寻找友链页并填入反链检测页 */
  async function handleDiscoverBacklink() {
    if (!form.url.trim()) {
      onError('请先填写链接地址');
      return;
    }
    setDiscovering(true);
    try {
      const res = await fetch('/api/links/backlink-discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: form.url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '抓取失败');
      if (!data.found) {
        onError('没找到对方的友链页，请手动填写');
      } else {
        setForm((prev) => ({ ...prev, backlinkScanUrl: String(data.scanUrl) }));
        onFetched?.(
          data.matchedUrl ? '已填入对方的友链页' : '已填入疑似友链页 该页里暂未找到本站链接'
        );
      }
    } catch (err) {
      onError((err as Error).message);
    }
    setDiscovering(false);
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
      const res = await fetch(editing ? `/api/links/${editing.id}` : '/api/links', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          url: form.url.trim(),
          logo: form.logo || null,
          description: form.description || null,
          contact: form.contact || null,
          groupId: form.groupId || null,
          status: form.status,
          featured: form.featured,
          backlinkScanUrl: form.backlinkScanUrl || null,
          rssUrl: form.rssUrl || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      onSaved(editing ? '友链已更新' : '友链已添加');
    } catch (err) {
      onError((err as Error).message);
    }
    setSaving(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">链接 *</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="example.com 或 https://example.com"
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
        <ImageInput
          value={form.logo}
          onChange={(v) => setForm((f) => ({ ...f, logo: v }))}
          placeholder="Logo URL 或上传"
          scene="friend_link"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-sm text-fg-muted">联系方式</label>
        <input
          type="text"
          value={form.contact}
          onChange={(e) => setForm((f) => ({ ...f, contact: e.target.value }))}
          placeholder="邮箱 / Telegram / 微信（仅后台可见）"
          className={inputClass}
        />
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
          <Select
            value={form.groupId}
            onChange={(value) => setForm((f) => ({ ...f, groupId: value }))}
            options={[
              { value: '', label: '未分组' },
              ...groups.map((group) => ({ value: group.id, label: group.name })),
            ]}
            ariaLabel="选择分组"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm text-fg-muted">订阅地址</label>
          <input
            type="text"
            value={form.rssUrl}
            onChange={(e) => setForm((f) => ({ ...f, rssUrl: e.target.value }))}
            placeholder="留空自动发现"
            className={inputClass}
          />
        </div>
        <div className="col-span-2 space-y-1.5">
          <label className="text-sm text-fg-muted">反链检测页</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={form.backlinkScanUrl}
              onChange={(e) => setForm((f) => ({ ...f, backlinkScanUrl: e.target.value }))}
              placeholder="对方友链页（可选）"
              className={inputClass}
            />
            <button
              type="button"
              onClick={handleDiscoverBacklink}
              disabled={discovering}
              title="去对方站点寻找友链页"
              className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-3 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-60"
            >
              {discovering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              抓取
            </button>
          </div>
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded border border-line px-3.5 py-2.5 transition-all duration-200 hover:border-primary/40">
        <span className="text-sm">
          精选友链
          <span className="ml-1.5 text-xs text-fg-muted">前台排在最前并显示精选标识</span>
        </span>
        <Toggle
          checked={form.featured}
          onChange={(v) => setForm((f) => ({ ...f, featured: v }))}
          label="精选友链"
        />
      </label>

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
