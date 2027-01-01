// components/admin/VersionManager.tsx — 版本管理器：版本封印、升级密钥、上传升级包、重启
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  KeyRound,
  Loader2,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';

interface Seal {
  version: string;
  buildId: string;
  sealedAt: string;
}

interface Snapshot {
  version: string;
  buildId: string;
  seal: Seal | null;
  sealValid: boolean;
  canManage: boolean;
  publicKeyFingerprint: string | null;
}

type Message = { type: 'ok' | 'error' | 'info'; text: string } | null;

export default function VersionManager() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [sealing, setSealing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [upgraded, setUpgraded] = useState<{ from: string; to: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/console/system/version', { cache: 'no-store' });
      if (!res.ok) throw new Error('请求失败');
      setSnapshot(await res.json());
    } catch {
      setMessage({ type: 'error', text: '读取版本信息失败' });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const seal = async () => {
    if (sealing) return;
    setSealing(true);
    setMessage(null);
    try {
      const res = await fetch('/api/console/system/version', { method: 'POST' });
      if (!res.ok) throw new Error();
      setMessage({ type: 'ok', text: '已加密封印当前版本' });
      await load();
    } catch {
      setMessage({ type: 'error', text: '封印失败' });
    }
    setSealing(false);
  };

  const upload = async (file: File) => {
    if (uploading) return;
    setUploading(true);
    setMessage(null);
    setUpgraded(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/console/system/upgrade', { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        from?: string;
        to?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || '升级失败');
      setUpgraded({ from: data.from ?? '', to: data.to ?? '' });
      setMessage({ type: 'ok', text: `升级文件已就位，数据库迁移已完成，重启后生效` });
      await load();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : '升级失败' });
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const restart = async () => {
    if (restarting) return;
    setRestarting(true);
    setMessage({ type: 'info', text: '正在重启进程，页面稍后自动恢复' });
    try {
      await fetch('/api/console/system/upgrade/restart', { method: 'POST' });
    } catch {
      /* 进程退出时连接会被断开，属正常现象 */
    }
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      try {
        const res = await fetch('/api/console/system/version', { cache: 'no-store' });
        if (res.ok) {
          clearInterval(timer);
          location.reload();
        }
      } catch {
        /* 重启中，继续等待 */
      }
      if (tries > 30) clearInterval(timer);
    }, 2000);
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-line bg-bg p-5 text-sm text-fg-muted shadow-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> 读取版本信息…
      </div>
    );
  }

  const valid = snapshot?.sealValid;

  return (
    <section className="rounded-xl border border-line bg-bg shadow-sm transition-all duration-300 hover:border-primary/30 hover:shadow-md">
      <div className="flex flex-wrap items-center gap-3 border-b border-line/70 px-5 py-4">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <PackageCheck className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">版本管理器</h2>
          <p className="mt-0.5 truncate text-[12px] text-fg-muted">
            当前 v{snapshot?.version} · 构建 {snapshot?.buildId.slice(0, 10) || '—'}
          </p>
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors duration-300 ${
            valid ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
          }`}
        >
          {valid ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          {valid ? '封印一致' : snapshot?.seal ? '封印不一致' : '未封印'}
        </span>
      </div>

      <div className="space-y-4 px-5 py-4">
        {snapshot?.seal && (
          <div className="rounded-lg bg-black/[0.02] px-3 py-2 text-[12px] text-fg-muted">
            封印记录：v{snapshot.seal.version} · 构建 {snapshot.seal.buildId.slice(0, 10) || '—'} ·{' '}
            {new Date(snapshot.seal.sealedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}
            <span className="ml-2 inline-flex items-center gap-1 text-emerald-600">
              <BadgeCheck className="h-3.5 w-3.5" /> AES-256-GCM 加密存储
            </span>
          </div>
        )}

        {snapshot?.canManage && (
          <div>
            <p className="mb-1.5 text-[12px] font-medium text-fg-muted">升级包验签公钥</p>
            <div className="flex items-center gap-2 rounded-lg border border-line bg-black/[0.02] px-3 py-2">
              <KeyRound className="h-4 w-4 shrink-0 text-primary" />
              <code className="min-w-0 flex-1 truncate font-mono text-[12px]">
                {snapshot.publicKeyFingerprint ?? '未配置 keys/root-public.pem'}
              </code>
              <span className="shrink-0 text-[11px] text-fg-muted">只读</span>
            </div>
            <p className="mt-1.5 text-[11px] text-fg-muted">
              分发版本只含公钥，只能验证签名、无法创建升级包；签名私钥仅保存在打包机 keys/root-private.pem
            </p>
          </div>
        )}

        {message && (
          <div
            className={`rounded-lg px-3 py-2 text-[12px] ${
              message.type === 'ok'
                ? 'bg-emerald-500/10 text-emerald-700'
                : message.type === 'error'
                  ? 'bg-red-500/10 text-red-600'
                  : 'bg-primary/10 text-primary'
            }`}
          >
            {message.text}
          </div>
        )}

        {upgraded && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] px-3 py-2.5">
            <span className="text-[12px] text-emerald-700">
              已从 v{upgraded.from} 升级到 v{upgraded.to}，重启进程后生效
            </span>
            <button
              type="button"
              onClick={restart}
              disabled={restarting}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.97] disabled:opacity-60"
            >
              {restarting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              立即重启
            </button>
          </div>
        )}

        {snapshot?.canManage && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={seal}
              disabled={sealing}
              className="flex h-[36px] items-center gap-1.5 rounded-lg border border-line bg-bg px-3 text-[13px] text-fg-muted transition-all duration-200 hover:border-primary/50 hover:text-primary active:scale-[0.98] disabled:opacity-60"
            >
              {sealing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              重新封印当前版本
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="flex h-[36px] items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {uploading ? '升级中…' : '上传升级包'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload(file);
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}
