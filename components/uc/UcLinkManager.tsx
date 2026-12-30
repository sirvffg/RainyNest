'use client';

// components/uc/UcLinkManager.tsx — 个人中心友链管理：展示归属自己的友链并就地修改信息
import { useState } from 'react';
import { Check, Globe, Loader2, PencilLine, Star, X } from 'lucide-react';

export interface UcLinkItem {
  id: string;
  name: string;
  url: string;
  logo: string | null;
  description: string | null;
  featured: boolean;
  status: string;
  backlinkState: string;
  checkState: string;
  /** 友链页面：自己站点上放置本站链接的页面（反链检测用） */
  backlinkScanUrl: string | null;
  /** RSS / Atom 订阅地址 */
  rssUrl: string | null;
}

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

const STATE_TEXT: Record<string, string> = {
  ACCESSIBLE: '访问正常',
  INACCESSIBLE: '暂时无法访问',
  UNKNOWN: '待检测',
};

export default function UcLinkManager({ initialLinks }: { initialLinks: UcLinkItem[] }) {
  const [links, setLinks] = useState(initialLinks);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    url: '',
    logo: '',
    description: '',
    backlinkScanUrl: '',
    rssUrl: '',
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  function startEdit(link: UcLinkItem) {
    setEditingId(link.id);
    setForm({
      name: link.name,
      url: link.url,
      logo: link.logo ?? '',
      description: link.description ?? '',
      backlinkScanUrl: link.backlinkScanUrl ?? '',
      rssUrl: link.rssUrl ?? '',
    });
    setMessage(null);
  }

  async function save(id: string) {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/uc/links/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          url: form.url.trim(),
          logo: form.logo.trim() || null,
          description: form.description.trim() || null,
          backlinkScanUrl: form.backlinkScanUrl.trim() || null,
          rssUrl: form.rssUrl.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '保存失败');
      setLinks((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                name: form.name.trim(),
                url: form.url.trim(),
                logo: form.logo.trim() || null,
                description: form.description.trim() || null,
                backlinkScanUrl: form.backlinkScanUrl.trim() || null,
                rssUrl: form.rssUrl.trim() || null,
              }
            : item
        )
      );
      setEditingId(null);
      setMessage({ type: 'ok', text: '友链信息已更新' });
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="anim-fade-in-up">
        <h1 className="text-xl font-bold">友链管理</h1>
        <p className="mt-1 text-sm text-fg-muted">这里是你申请并通过审核的友链 可以直接修改站点名称 地址 图标 描述 友链页面与订阅地址</p>
      </header>

      {message && (
        <p
          className={`anim-fade-in rounded border px-3 py-2 text-sm ${
            message.type === 'ok'
              ? 'border-primary/30 bg-primary/5 text-primary'
              : 'border-red-300 bg-red-50 text-red-600'
          }`}
        >
          {message.text}
        </p>
      )}

      {links.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line p-12 text-center text-sm text-fg-muted anim-fade-in">
          还没有归属你的友链
        </div>
      ) : (
        <div className="space-y-3 stagger">
          {links.map((link) => (
            <div
              key={link.id}
              className="rounded-lg border border-line bg-bg p-4 transition-colors duration-200 anim-fade-in-up"
            >
              <div className="flex items-start gap-3">
                {link.logo ? (
                  <img src={link.logo} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-bg-secondary text-fg-muted">
                    <Globe className="h-5 w-5" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="inline-flex items-center gap-1.5 text-sm font-medium">
                    <span className="truncate">{link.name}</span>
                    {link.featured && (
                      <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        <Star className="h-2.5 w-2.5 fill-current" />
                        精选
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-fg-muted">{link.url}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">
                    {STATE_TEXT[link.checkState] ?? '待检测'}
                    {link.status === 'HIDDEN' ? ' · 前台已隐藏' : ''}
                  </p>
                </div>
                {editingId === link.id ? (
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
                  >
                    <X className="h-3.5 w-3.5" />
                    取消
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => startEdit(link)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2.5 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95"
                  >
                    <PencilLine className="h-3.5 w-3.5" />
                    编辑
                  </button>
                )}
              </div>

              {editingId === link.id && (
                <div className="mt-4 grid gap-3 border-t border-line pt-4 anim-fade-in sm:grid-cols-2">
                  <input
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="站点名称 *"
                    maxLength={100}
                    className={inputClass}
                  />
                  <input
                    value={form.url}
                    onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                    placeholder="站点地址 如 example.com *"
                    className={inputClass}
                  />
                  <input
                    value={form.logo}
                    onChange={(e) => setForm((f) => ({ ...f, logo: e.target.value }))}
                    placeholder="站点图标 URL（可选）"
                    className={inputClass}
                  />
                  <input
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="一句话介绍（可选）"
                    maxLength={500}
                    className={inputClass}
                  />
                  <input
                    value={form.backlinkScanUrl}
                    onChange={(e) => setForm((f) => ({ ...f, backlinkScanUrl: e.target.value }))}
                    placeholder="友链页面 您站上放置本站链接的地址（可选）"
                    className={inputClass}
                  />
                  <input
                    value={form.rssUrl}
                    onChange={(e) => setForm((f) => ({ ...f, rssUrl: e.target.value }))}
                    placeholder="RSS 订阅地址（可选 留空自动发现）"
                    className={inputClass}
                  />
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void save(link.id)}
                      className="inline-flex items-center gap-1.5 rounded bg-primary px-3.5 py-2 text-sm font-medium text-white transition-all duration-200 hover:opacity-90 active:scale-95 disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
