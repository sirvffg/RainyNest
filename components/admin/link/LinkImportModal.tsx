'use client';

// components/admin/link/LinkImportModal.tsx — 批量导入：粘贴浏览器书签文件，先预览再入库
import { useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import Modal from '@/components/admin/Modal';

interface PreviewItem {
  name: string;
  url: string;
  description: string | null;
  group: string | null;
  exists: boolean;
}

interface Props {
  open: boolean;
  groups: { id: string; name: string }[];
  onClose: () => void;
  onImported: (message: string) => void;
  onError: (message: string) => void;
}

export default function LinkImportModal({ open, groups, onClose, onImported, onError }: Props) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<PreviewItem[] | null>(null);
  const [targetGroup, setTargetGroup] = useState('');
  const [createGroups, setCreateGroups] = useState(true);
  const [busy, setBusy] = useState(false);

  async function submit(commit: boolean) {
    if (!text.trim()) {
      onError('请粘贴书签文件内容');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/links/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: text,
          commit,
          createGroups,
          groupId: targetGroup || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '导入失败');
      if (!commit) {
        setPreview(data.preview ?? []);
        if ((data.preview ?? []).length === 0) onError('没有解析到可导入的书签');
      } else {
        onImported(`已导入 ${data.created ?? 0} 条，跳过 ${data.skipped ?? 0} 条`);
        setText('');
        setPreview(null);
        onClose();
      }
    } catch (err) {
      onError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="批量导入友链"
      maxWidth="max-w-3xl"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-fg-muted">
            支持浏览器导出的书签 HTML，或 [{'{"name","url","group"}'}] 形式的 JSON
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => submit(false)}
              disabled={busy}
              className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:opacity-60"
            >
              解析预览
            </button>
            <button
              type="button"
              onClick={() => submit(true)}
              disabled={busy || !preview}
              className="liquid-btn liquid-btn-sm inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              确认导入
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPreview(null);
          }}
          rows={6}
          placeholder="把书签文件（bookmarks.html）的全部内容粘贴到这里"
          className="w-full rounded border border-line bg-bg px-3 py-2 font-mono text-xs outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={createGroups}
              onChange={(e) => setCreateGroups(e.target.checked)}
              className="h-4 w-4"
            />
            按书签文件夹自动建分组
          </label>
          <label className="flex items-center gap-2 text-fg-muted">
            统一放入
            <select
              value={targetGroup}
              onChange={(e) => setTargetGroup(e.target.value)}
              className="rounded border border-line bg-bg px-2 py-1 text-sm"
            >
              <option value="">（不指定）</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {preview && (
          <div className="anim-fade-in max-h-64 overflow-y-auto rounded border border-line">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-bg-secondary text-left text-fg-muted">
                <tr>
                  <th className="px-3 py-2">名称</th>
                  <th className="px-3 py-2">地址</th>
                  <th className="px-3 py-2">分组</th>
                  <th className="px-3 py-2">状态</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((item, index) => (
                  <tr key={`${item.url}-${index}`} className="border-t border-line">
                    <td className="px-3 py-2">{item.name}</td>
                    <td className="max-w-[240px] truncate px-3 py-2 text-fg-muted">{item.url}</td>
                    <td className="px-3 py-2 text-fg-muted">{item.group ?? '未分组'}</td>
                    <td className="px-3 py-2">
                      {item.exists ? (
                        <span className="text-fg-muted">已存在，跳过</span>
                      ) : (
                        <span className="text-primary">待导入</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
