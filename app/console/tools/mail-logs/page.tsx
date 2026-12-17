'use client';

// app/console/tools/mail-logs/page.tsx — 邮件记录与模板管理
import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Mail,
  Pencil,
  RotateCcw,
  Save,
  Send,
  XCircle,
} from 'lucide-react';

interface MailLogItem {
  id: string;
  scene: string | null;
  to: string;
  subject: string;
  provider: string | null;
  status: string;
  error: string | null;
  createdAt: string;
}

interface TemplateItem {
  scene: string;
  label: string;
  subject: string;
  html: string;
  vars: string[];
  custom: boolean;
}

const SCENE_LABELS: Record<string, string> = {
  code: '验证码',
  'comment-approved': '评论审核通过',
  'comment-reply': '评论回复',
  'new-comment': '新评论待审核',
  'link-application': '友链申请',
  'link-application-approved': '友链通过',
  'link-application-rejected': '友链拒绝',
  test: '通道测试',
};

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

export default function MailLogsPage() {
  const [tab, setTab] = useState<'logs' | 'templates'>('logs');
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<MailLogItem[]>([]);
  const [stats, setStats] = useState({ total: 0, sent: 0, failed: 0, today: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<'ALL' | 'SENT' | 'FAILED'>('ALL');
  const pageSize = 20;

  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ subject: '', html: '' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (status !== 'ALL') query.set('status', status);
      const res = await fetch(`/api/console/mail-logs?${query.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载失败');
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      setStats(data.stats ?? { total: 0, sent: 0, failed: 0, today: 0 });
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setLoading(false);
  }, [page, status]);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/console/mail-templates', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载失败');
      setTemplates(data.templates ?? []);
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (tab === 'logs') void loadLogs();
    else void loadTemplates();
  }, [tab, loadLogs, loadTemplates]);

  async function saveTemplate(scene: string, reset = false) {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/console/mail-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          reset ? { scene, reset: true } : { scene, subject: draft.subject, html: draft.html }
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      setMessage({ type: 'ok', text: reset ? '已还原默认模板' : '模板已保存' });
      setEditing(null);
      await loadTemplates();
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setSaving(false);
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">邮件记录</h1>
          <p className="mt-1 text-sm text-fg-muted">查看系统发出的邮件 并自定义每个场景的邮件模板</p>
        </div>
        <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
          {(
            [
              { key: 'logs', label: '发送记录', icon: Send },
              { key: 'templates', label: '邮件模板', icon: Mail },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setTab(item.key);
                setMessage(null);
              }}
              className={`flex items-center gap-2 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-[0.98] ${
                tab === item.key ? 'bg-bg text-primary shadow-sm' : 'text-fg-muted hover:text-fg'
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {message && (
        <p
          className={`anim-fade-in rounded border px-3 py-2 text-sm ${
            message.type === 'ok' ? 'border-primary/30 text-primary' : 'border-red-300 text-red-500'
          }`}
        >
          {message.text}
        </p>
      )}

      {tab === 'logs' && (
        <>
          <div className="stagger grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: '累计发送', value: stats.total },
              { label: '发送成功', value: stats.sent },
              { label: '发送失败', value: stats.failed },
              { label: '今日发送', value: stats.today },
            ].map((card) => (
              <div
                key={card.label}
                className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-200 hover:border-primary/40"
              >
                <p className="text-xs text-fg-muted">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: 'ALL', label: '全部' },
                { key: 'SENT', label: '成功' },
                { key: 'FAILED', label: '失败' },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setStatus(f.key);
                  setPage(1);
                }}
                className={`rounded border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                  status === f.key
                    ? 'border-primary/50 text-primary'
                    : 'border-line text-fg-muted hover:border-primary/40 hover:text-primary'
                }`}
              >
                {f.label}
              </button>
            ))}
            <span className="ml-auto text-xs text-fg-muted">共 {total} 条</span>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-bg">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-bg-secondary text-left text-xs text-fg-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">时间</th>
                    <th className="px-3 py-2 font-medium">场景</th>
                    <th className="px-3 py-2 font-medium">收件人</th>
                    <th className="px-3 py-2 font-medium">主题</th>
                    <th className="px-3 py-2 font-medium">通道</th>
                    <th className="px-3 py-2 font-medium">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-10 text-center text-fg-muted">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-10 text-center text-fg-muted">
                        暂无记录
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr
                        key={item.id}
                        className="anim-fade-in border-t border-line transition-colors duration-200 hover:bg-bg-secondary/50"
                      >
                        <td className="whitespace-nowrap px-3 py-2 text-xs text-fg-muted">
                          {new Date(item.createdAt).toLocaleString('zh-CN')}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs">
                          {SCENE_LABELS[item.scene || ''] || item.scene || '-'}
                        </td>
                        <td className="max-w-[180px] truncate px-3 py-2 text-xs">{item.to}</td>
                        <td className="max-w-[240px] truncate px-3 py-2" title={item.error || item.subject}>
                          {item.subject}
                        </td>
                        <td className="px-3 py-2 text-xs text-fg-muted">{item.provider || '-'}</td>
                        <td className="px-3 py-2">
                          {item.status === 'SENT' ? (
                            <span className="inline-flex items-center gap-1 text-xs text-primary">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              成功
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-red-500">
                              <XCircle className="h-3.5 w-3.5" />
                              失败
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-line px-3 py-2 text-xs text-fg-muted">
              <span>
                第 {page} / {totalPages} 页
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-line p-1 transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded border border-line p-1 transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'templates' && (
        <div className="space-y-3">
          {loading && templates.length === 0 ? (
            <div className="flex justify-center py-10 text-fg-muted">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            templates.map((tpl) => (
              <div
                key={tpl.scene}
                className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-200 hover:border-primary/40"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{tpl.label}</span>
                    <span className="rounded bg-bg-secondary px-1.5 py-0.5 text-[11px] text-fg-muted">
                      {tpl.custom ? '已自定义' : '默认模板'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (editing === tpl.scene) {
                        setEditing(null);
                        return;
                      }
                      setEditing(tpl.scene);
                      setDraft({ subject: tpl.subject, html: tpl.html });
                      setMessage(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    {editing === tpl.scene ? '收起' : '编辑'}
                  </button>
                </div>

                <p className="mt-1 text-xs text-fg-muted">
                  变量：
                  {tpl.vars.map((v) => (
                    <code key={v} className="mr-1 rounded bg-bg-secondary px-1 py-0.5 text-[11px]">
                      {`{{${v}}}`}
                    </code>
                  ))}
                </p>

                {editing === tpl.scene && (
                  <div className="anim-fade-in-up mt-3 space-y-2">
                    <div className="space-y-1">
                      <label className="text-xs text-fg-muted">邮件主题</label>
                      <input
                        value={draft.subject}
                        onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-fg-muted">邮件正文（HTML）</label>
                      <textarea
                        value={draft.html}
                        onChange={(e) => setDraft((d) => ({ ...d, html: e.target.value }))}
                        rows={6}
                        className={`${inputClass} font-mono text-xs`}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveTemplate(tpl.scene)}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-50"
                      >
                        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        保存模板
                      </button>
                      {tpl.custom && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => saveTemplate(tpl.scene, true)}
                          className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-red-300 hover:text-red-500 active:scale-95 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          还原默认
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
