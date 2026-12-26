'use client';

// app/console/tools/notify-logs/page.tsx — 通知记录（邮件 / 短信）与邮件模板管理
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '@/components/admin/Modal';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Info,
  Loader2,
  Mail,
  MessageSquareText,
  Pencil,
  PencilLine,
  RotateCcw,
  Save,
  Send,
  Smartphone,
  XCircle,
} from 'lucide-react';

interface NotifyLogItem {
  id: string;
  channel: string;
  scene: string | null;
  target: string;
  subject: string | null;
  body: string | null;
  provider: string | null;
  status: string;
  error: string | null;
  messageId: string | null;
  createdAt: string;
}

interface TemplateItem {
  scene: string;
  label: string;
  subject: string;
  html: string;
  vars: string[];
  /** 变量名 → 中文说明 */
  varLabels?: Record<string, string>;
  /** 注册方插件目录标识；内置模板为 null */
  plugin?: string | null;
  custom: boolean;
}

const SCENE_LABELS: Record<string, string> = {
  code: '验证码',
  'comment-approved': '评论审核通过',
  'comment-reply': '评论回复',
  'new-comment': '新评论待审核',
  'link-application': '友链申请',
  'link-application-approved': '友链通过',
  'link-account-created': '友链通过建号',
  'link-application-rejected': '友链拒绝',
  test: '通道测试',
};

const CHANNEL_FILTERS = [
  { key: '', label: '全部' },
  { key: 'MAIL', label: '邮件' },
  { key: 'SMS', label: '短信' },
] as const;

const inputClass =
  'w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20';

// 预览用示例变量：与 lib/notify 中 buildMailVars 的变量名保持一致
const PREVIEW_VARS: Record<string, string> = {
  siteName: 'RainyNest',
  siteUrl: 'https://rainynest.example',
  code: '835201',
  title: '如何搭建一个属于自己的博客',
  content: '这篇文章写得很清楚 我学到了不少 感谢分享',
  author: '林间小雨',
  replier: '站长',
  pendingText: '新评论待审核',
  name: '雨天小站',
  note: '站点内容与原站点不一致 请调整后重新提交',
  url: 'https://rainynest.example/blog/hello',
  reviewUrl: 'https://rainynest.example/console/links/applications',
  linksUrl: 'https://rainynest.example/links',
  username: 'link_user_8f2c1a',
  password: 'Ab3xK9tR2z',
  loginUrl: 'https://rainynest.example/signin',
};

// 统一邮件外壳可用变量（与后端 MAIL_LAYOUT_VARS 一致）
const LAYOUT_VARS = [
  { name: 'content', label: '邮件正文插入点' },
  { name: 'siteName', label: '站点名称' },
  { name: 'siteUrl', label: '站点地址' },
];

/** 通用变量替换：未知变量原样保留 */
function fillVars(template: string, vars: Record<string, string>): string {
  return String(template || '').replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_m, key: string) => vars[key] ?? `{{${key}}}`
  );
}

/** 预览变量替换：优先用接口下发的真实站点信息，未知变量保留原样 */
function fillPreview(template: string, extra?: Record<string, string>): string {
  return fillVars(template, { ...PREVIEW_VARS, ...(extra ?? {}) });
}

/** 把内容块包成与真实发信一致的外壳（外壳由后台配置），样式与后台主题隔离 */
function buildPreviewDoc(
  html: string,
  layoutHtml: string,
  vars?: Record<string, string>
): string {
  const body = html || '<p style="color:#8b949e">正文为空</p>';
  const layout = String(layoutHtml || '').trim();
  let inner = body;
  if (layout) {
    const hasSlot = /\{\{\s*content\s*\}\}/.test(layout);
    const filled = fillVars(layout, { ...PREVIEW_VARS, ...(vars ?? {}), content: body });
    inner = hasSlot ? filled : `${filled}\n${body}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
body{margin:0;background:#f4f7fb}
img{max-width:100%;height:auto}
a{color:#3b5f96}
p{margin:0 0 10px}
</style></head><body>${inner}</body></html>`;
}

export default function NotifyLogsPage() {
  const [tab, setTab] = useState<'logs' | 'templates'>('logs');
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<NotifyLogItem[]>([]);
  const [stats, setStats] = useState({ total: 0, sent: 0, failed: 0, today: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<'ALL' | 'SENT' | 'FAILED'>('ALL');
  const [channel, setChannel] = useState<'' | 'MAIL' | 'SMS'>('');
  // 场景中文名（含插件登记的场景，由接口下发）
  const [sceneLabels, setSceneLabels] = useState<Record<string, string>>({});
  const pageSize = 20;

  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  // 统一邮件外壳（模板正文外面那层）
  const [layoutHtml, setLayoutHtml] = useState('');
  const [layoutCustom, setLayoutCustom] = useState(false);
  const [layoutEditing, setLayoutEditing] = useState(false);
  const [layoutMode, setLayoutMode] = useState<'edit' | 'preview'>('edit');
  const [layoutDraft, setLayoutDraft] = useState('');
  // 预览示例变量：站点名与地址由接口按真实设置下发
  const [previewVars, setPreviewVars] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ subject: '', html: '' });
  // 展开后的视图：编辑表单 / 渲染预览
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [selectedLog, setSelectedLog] = useState<NotifyLogItem | null>(null);
  // 详情弹框内切换：总览 / 正文
  const [detailTab, setDetailTab] = useState<'overview' | 'body'>('overview');
  // 页签渲染到控制台 header 右侧
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (status !== 'ALL') query.set('status', status);
      if (channel) query.set('channel', channel);
      const res = await fetch(`/api/console/notify-logs?${query.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载失败');
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
      setStats(data.stats ?? { total: 0, sent: 0, failed: 0, today: 0 });
      setSceneLabels(data.sceneLabels ?? {});
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setLoading(false);
  }, [page, status, channel]);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/console/mail-templates', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载失败');
      setTemplates(data.templates ?? []);
      setLayoutHtml(data.layout?.html ?? '');
      setLayoutCustom(Boolean(data.layout?.custom));
      setPreviewVars(data.sample ?? {});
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

  // 保存统一邮件外壳（reset 时还原默认）
  async function saveLayout(reset = false) {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/console/mail-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reset ? { layout: true, reset: true } : { layout: true, html: layoutDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      setMessage({ type: 'ok', text: reset ? '已还原默认外壳' : '外壳已保存 所有邮件立即生效' });
      setLayoutEditing(false);
      await loadTemplates();
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    }
    setSaving(false);
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // 表格横向拖拽：窗口变窄出现横向溢出时 按住鼠标左右拖动即可查看完整内容
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableDrag = useRef({ down: false, moved: false, startX: 0, startLeft: 0 });
  // 拖拽结束后紧随的 click 不应触发详情
  const suppressTableClick = useRef(false);

  function handleTablePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    if (!el || e.pointerType !== 'mouse' || el.scrollWidth <= el.clientWidth) return;
    tableDrag.current = { down: true, moved: false, startX: e.clientX, startLeft: el.scrollLeft };
  }

  function handleTablePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    const drag = tableDrag.current;
    if (!el || !drag.down) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved) {
      // 小位移仍视为点击 避免误伤行内交互
      if (Math.abs(dx) < 4) return;
      drag.moved = true;
      el.setPointerCapture(e.pointerId);
      el.style.userSelect = 'none';
      el.style.cursor = 'grabbing';
    }
    el.scrollLeft = drag.startLeft - dx;
  }

  function endTableDrag(e: React.PointerEvent<HTMLDivElement>) {
    const el = tableScrollRef.current;
    const drag = tableDrag.current;
    if (!el || !drag.down) return;
    if (drag.moved) {
      suppressTableClick.current = true;
      window.setTimeout(() => {
        suppressTableClick.current = false;
      }, 0);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      el.style.userSelect = '';
      el.style.cursor = '';
    }
    drag.down = false;
    drag.moved = false;
  }

  // 外壳预览用的示例正文：取验证码模板内容，没有则用通用示例
  const layoutSampleContent = (() => {
    const sample = templates.find((t) => t.scene === 'code') || templates[0];
    return sample ? fillPreview(sample.html, previewVars) : '<p>邮件正文示例</p>';
  })();

  return (
    <div className="space-y-5">
      {/* 页签渲染到控制台 header 右侧 与页面标题同一行 */}
      {headerSlot &&
        createPortal(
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
          </div>,
          headerSlot
        )}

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
          <div className="stagger grid grid-cols-4 gap-2 sm:gap-3">
            {[
              { label: '累计发送', value: stats.total },
              { label: '发送成功', value: stats.sent },
              { label: '发送失败', value: stats.failed },
              { label: '今日发送', value: stats.today },
            ].map((card) => (
              <div
                key={card.label}
                className="anim-fade-in-up rounded-lg border border-line bg-bg p-2.5 transition-all duration-200 hover:border-primary/40 sm:p-3"
              >
                <p className="truncate text-[11px] text-fg-muted sm:text-xs">{card.label}</p>
                <p className="mt-0.5 text-lg font-semibold sm:mt-1 sm:text-xl">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {CHANNEL_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setChannel(f.key);
                  setPage(1);
                }}
                className={`rounded border px-3 py-1.5 text-xs transition-all duration-200 active:scale-95 ${
                  channel === f.key
                    ? 'border-primary/50 text-primary'
                    : 'border-line text-fg-muted hover:border-primary/40 hover:text-primary'
                }`}
              >
                {f.label}
              </button>
            ))}
            <span className="h-4 w-px bg-line" />
            {(
              [
                { key: 'ALL', label: '全部状态' },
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
            <div
              ref={tableScrollRef}
              onPointerDown={handleTablePointerDown}
              onPointerMove={handleTablePointerMove}
              onPointerUp={endTableDrag}
              onPointerCancel={endTableDrag}
              onClickCapture={(e) => {
                if (suppressTableClick.current) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              className="cursor-grab overflow-x-auto active:cursor-grabbing"
            >
              <table className="w-full min-w-[780px] text-sm">
                <thead className="bg-bg-secondary text-left text-xs text-fg-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">时间</th>
                    <th className="px-3 py-2 font-medium">渠道</th>
                    <th className="px-3 py-2 font-medium">场景</th>
                    <th className="px-3 py-2 font-medium">收件人</th>
                    <th className="px-3 py-2 font-medium">内容</th>
                    <th className="px-3 py-2 font-medium">通道</th>
                    <th className="px-3 py-2 font-medium">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-fg-muted">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-fg-muted">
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
                        <td className="whitespace-nowrap px-3 py-2">
                          {item.channel === 'SMS' ? (
                            <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                              <Smartphone className="h-3.5 w-3.5" />
                              短信
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                              <Mail className="h-3.5 w-3.5" />
                              邮件
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs">
                          {sceneLabels[item.scene || ''] ||
                            SCENE_LABELS[item.scene || ''] ||
                            item.scene ||
                            '-'}
                        </td>
                        <td className="max-w-[180px] truncate px-3 py-2 text-xs">{item.target}</td>
                        <td
                          className="max-w-[240px] cursor-pointer truncate px-3 py-2 transition-colors duration-200 hover:text-primary"
                          title="点击查看详情"
                          onClick={() => {
                            setSelectedLog(item);
                            setDetailTab('overview');
                          }}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {item.subject || '-'}
                            <MessageSquareText className="h-3 w-3 shrink-0 opacity-50" />
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs text-fg-muted">{item.provider || '-'}</td>
                        <td className="px-3 py-2">
                          {item.status === 'SENT' ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-primary">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              成功
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-red-500">
                              <XCircle className="h-3.5 w-3.5 shrink-0" />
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
          <div className="anim-fade-in-up flex items-start gap-2 rounded-lg border border-line bg-bg-secondary/60 p-3 text-xs text-fg-muted">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              短信模板需在服务商控制台创建并通过审核 这里只展示变量与发送记录 验证码模板变量为
              <code className="mx-1 rounded bg-bg px-1 py-0.5">code</code>
              通知模板变量为
              <code className="mx-1 rounded bg-bg px-1 py-0.5">name</code>
              <code className="mx-1 rounded bg-bg px-1 py-0.5">url</code>
              模板 ID 在系统设置的短信配置里填写
            </p>
          </div>

          {/* 统一邮件外壳：所有模板正文外面那一层，可整体编辑与预览 */}
          <div className="anim-fade-in-up rounded-lg border border-line bg-bg p-4 transition-all duration-200 hover:border-primary/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">邮件外壳</span>
                <span className="rounded bg-bg-secondary px-1.5 py-0.5 text-[11px] text-fg-muted">
                  {layoutCustom ? '已自定义' : '默认模板'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (layoutEditing) {
                    setLayoutEditing(false);
                    return;
                  }
                  setLayoutEditing(true);
                  setLayoutMode('edit');
                  setLayoutDraft(layoutHtml);
                  setMessage(null);
                }}
                className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
              >
                <Pencil className="h-3.5 w-3.5" />
                {layoutEditing ? '收起' : '编辑'}
              </button>
            </div>

            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
              <span>变量：</span>
              {LAYOUT_VARS.map((v) => (
                <span key={v.name} className="inline-flex items-center gap-1">
                  <code className="rounded bg-bg-secondary px-1 py-0.5 text-[11px]">
                    {`{{${v.name}}}`}
                  </code>
                  <span className="text-[11px] opacity-80">{v.label}</span>
                </span>
              ))}
            </p>

            {layoutEditing && (
              <div className="anim-fade-in-up mt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                    {(
                      [
                        { key: 'edit', label: '编辑', icon: PencilLine },
                        { key: 'preview', label: '预览', icon: Eye },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setLayoutMode(item.key)}
                        className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs transition-all duration-200 active:scale-[0.98] ${
                          layoutMode === item.key
                            ? 'bg-bg text-primary shadow-sm'
                            : 'text-fg-muted hover:text-fg'
                        }`}
                      >
                        <item.icon className="h-3.5 w-3.5" />
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-fg-muted">
                    外壳会套在所有邮件正文外面 保存后立即生效
                  </span>
                </div>

                {layoutMode === 'edit' ? (
                  <textarea
                    value={layoutDraft}
                    onChange={(e) => setLayoutDraft(e.target.value)}
                    rows={12}
                    className={`${inputClass} font-mono text-xs`}
                  />
                ) : (
                  <div className="anim-fade-in overflow-hidden rounded-lg border border-line">
                    <iframe
                      title="邮件外壳预览"
                      sandbox=""
                      srcDoc={buildPreviewDoc(layoutSampleContent, layoutDraft, previewVars)}
                      className="h-[440px] w-full border-0 bg-white"
                    />
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => saveLayout()}
                    className="inline-flex items-center gap-1.5 rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    保存外壳
                  </button>
                  {layoutCustom && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => saveLayout(true)}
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
                    {tpl.plugin && (
                      <span className="rounded border border-primary/30 px-1.5 py-0.5 text-[11px] text-primary">
                        插件模板
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (editing === tpl.scene && mode === 'preview') {
                          setEditing(null);
                          return;
                        }
                        setEditing(tpl.scene);
                        setDraft({ subject: tpl.subject, html: tpl.html });
                        setMode('preview');
                        setMessage(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {editing === tpl.scene && mode === 'preview' ? '收起' : '预览'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (editing === tpl.scene && mode === 'edit') {
                          setEditing(null);
                          return;
                        }
                        setEditing(tpl.scene);
                        setDraft({ subject: tpl.subject, html: tpl.html });
                        setMode('edit');
                        setMessage(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded border border-line px-2.5 py-1 text-xs transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      {editing === tpl.scene && mode === 'edit' ? '收起' : '编辑'}
                    </button>
                  </div>
                </div>

                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted">
                  <span>变量：</span>
                  {tpl.vars.map((v) => (
                    <span key={v} className="inline-flex items-center gap-1">
                      <code className="rounded bg-bg-secondary px-1 py-0.5 text-[11px]">
                        {`{{${v}}}`}
                      </code>
                      <span className="text-[11px] opacity-80">
                        {tpl.varLabels?.[v] || '未说明'}
                      </span>
                    </span>
                  ))}
                </p>

                {editing === tpl.scene && (
                  <div className="anim-fade-in-up mt-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
                        {(
                          [
                            { key: 'edit', label: '编辑', icon: PencilLine },
                            { key: 'preview', label: '预览', icon: Eye },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => setMode(item.key)}
                            className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs transition-all duration-200 active:scale-[0.98] ${
                              mode === item.key
                                ? 'bg-bg text-primary shadow-sm'
                                : 'text-fg-muted hover:text-fg'
                            }`}
                          >
                            <item.icon className="h-3.5 w-3.5" />
                            {item.label}
                          </button>
                        ))}
                      </div>
                      <span className="text-[11px] text-fg-muted">
                        预览使用示例数据 未覆盖的变量原样显示
                      </span>
                    </div>

                    {mode === 'edit' ? (
                      <div className="space-y-2">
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
                            rows={8}
                            className={`${inputClass} font-mono text-xs`}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="anim-fade-in overflow-hidden rounded-lg border border-line">
                        <div className="border-b border-line bg-bg-secondary px-3 py-2">
                          <p className="text-[11px] text-fg-muted">邮件主题</p>
                          <p className="mt-0.5 break-words text-sm font-medium">
                            {fillPreview(draft.subject, previewVars) || '（未填写主题）'}
                          </p>
                        </div>
                        <iframe
                          title={`${tpl.label} 预览`}
                          sandbox=""
                          srcDoc={buildPreviewDoc(
                            fillPreview(draft.html, previewVars),
                            layoutEditing ? layoutDraft : layoutHtml,
                            previewVars
                          )}
                          className="h-[380px] w-full border-0 bg-white"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveTemplate(tpl.scene)}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-bg px-3 py-1.5 text-xs transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-95 disabled:opacity-50"
                      >
                        {saving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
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

      <Modal
        open={!!selectedLog}
        onClose={() => setSelectedLog(null)}
        title="通知记录详情"
        maxWidth="max-w-xl"
      >
        {selectedLog && (
          <div className="space-y-3 text-sm">
            {/* 详情内的分段切换：与页面顶部「发送记录 / 邮件模板」同款样式 */}
            <div className="flex gap-1 rounded-lg border border-line bg-bg-secondary p-1">
              {(
                [
                  { key: 'overview', label: '总览', icon: Info },
                  { key: 'body', label: '正文', icon: FileText },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setDetailTab(item.key)}
                  className={`flex items-center gap-2 rounded px-3 py-1.5 text-sm transition-all duration-200 active:scale-[0.98] ${
                    detailTab === item.key
                      ? 'bg-bg text-primary shadow-sm'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </button>
              ))}
            </div>

            {detailTab === 'overview' ? (
              <div key="overview" className="anim-fade-in space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <InfoRow label="发送时间" value={new Date(selectedLog.createdAt).toLocaleString('zh-CN')} />
                  <InfoRow
                    label="渠道"
                    value={
                      selectedLog.channel === 'SMS' ? (
                        <span className="inline-flex items-center gap-1 text-fg-muted">
                          <Smartphone className="h-3.5 w-3.5" />
                          短信
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-fg-muted">
                          <Mail className="h-3.5 w-3.5" />
                          邮件
                        </span>
                      )
                    }
                  />
                  <InfoRow
                    label="场景"
                    value={
                      sceneLabels[selectedLog.scene || ''] ||
                      SCENE_LABELS[selectedLog.scene || ''] ||
                      selectedLog.scene ||
                      '-'
                    }
                  />
                  <InfoRow label="通道" value={selectedLog.provider || '-'} />
                  <InfoRow
                    label="状态"
                    value={
                      selectedLog.status === 'SENT' ? (
                        <span className="inline-flex items-center gap-1 text-primary">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          发送成功
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-500">
                          <XCircle className="h-3.5 w-3.5" />
                          发送失败
                        </span>
                      )
                    }
                  />
                  <InfoRow label="消息 ID" value={selectedLog.messageId || '-'} />
                </div>

                <InfoBlock label="收件人" value={selectedLog.target || '-'} />
                <InfoBlock label="主题" value={selectedLog.subject || '-'} multiline />

                {selectedLog.error && (
                  <InfoBlock label="错误信息" value={selectedLog.error} multiline error />
                )}
              </div>
            ) : (
              <div key="body" className="anim-fade-in">
                {selectedLog.body ? (
                  selectedLog.channel === 'SMS' ? (
                    <SmsBodyPanel raw={selectedLog.body} />
                  ) : (
                    <MailBodyPanel html={selectedLog.body} />
                  )
                ) : (
                  <p className="rounded border border-line px-3 py-10 text-center text-xs text-fg-muted">
                    （无正文内容）
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded border border-line bg-bg-secondary/40 px-3 py-2">
      <p className="text-[11px] text-fg-muted">{label}</p>
      <p className="mt-0.5 break-all text-xs">{value}</p>
    </div>
  );
}

function InfoBlock({
  label,
  value,
  multiline,
  error,
}: {
  label: string;
  value: React.ReactNode;
  multiline?: boolean;
  error?: boolean;
}) {
  return (
    <div
      className={`rounded border px-3 py-2 ${
        error
          ? 'border-red-300 bg-red-50 text-red-600'
          : 'border-line bg-bg-secondary/40'
      }`}
    >
      <p className={`text-[11px] ${error ? 'opacity-70' : 'text-fg-muted'}`}>{label}</p>
      <p
        className={`mt-0.5 text-xs ${multiline ? 'whitespace-pre-wrap break-words' : 'break-all'} ${
          error ? 'font-mono' : ''
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function MailBodyPanel({ html }: { html: string }) {
  return (
    <iframe
      title="邮件正文"
      sandbox=""
      srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:12px;background:#fff;font-size:13px;color:#333;line-height:1.6}
img{max-width:100%}
a{color:#3b5f96}
</style></head><body>${html}</body></html>`}
      className="anim-fade-in h-[320px] w-full rounded border border-line bg-white"
    />
  );
}

function SmsBodyPanel({ raw }: { raw: string }) {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    /* ignore */
  }

  return (
    <div className="anim-fade-in overflow-hidden rounded border border-line">
      <div className="border-b border-line bg-bg-secondary/40 px-3 py-1.5 text-[11px] text-fg-muted">
        短信模板变量
      </div>
      {parsed && typeof parsed === 'object' ? (
        <div className="divide-y divide-line">
          {Object.entries(parsed).map(([k, v]) => (
            <div key={k} className="flex items-center text-xs">
              <span className="w-24 shrink-0 bg-bg-secondary/60 px-3 py-2 text-fg-muted">{k}</span>
              <span className="px-3 py-2 font-mono break-all">{String(v)}</span>
            </div>
          ))}
          {Object.keys(parsed).length === 0 && (
            <p className="px-3 py-2 text-xs text-fg-muted">（无变量）</p>
          )}
        </div>
      ) : (
        <p className="px-3 py-2 text-xs font-mono break-all">{raw}</p>
      )}
    </div>
  );
}
