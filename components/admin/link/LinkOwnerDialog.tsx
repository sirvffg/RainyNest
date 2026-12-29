'use client';

// components/admin/link/LinkOwnerDialog.tsx — 友链归属账号：绑定已有用户 / 用联系方式邮箱新建用户
import { useEffect, useMemo, useState } from 'react';
import { Loader2, Mail, UserRound } from 'lucide-react';
import Modal from '@/components/admin/Modal';
import { useToast } from '@/components/admin/Toast';

interface UserOption {
  id: string;
  username: string;
  email: string | null;
}

interface Props {
  open: boolean;
  link: { id: string; name: string; contact: string | null } | null;
  onClose: () => void;
  /** 绑定成功后回传最新归属，供列表就地更新 */
  onBound: (owner: { id: string; username: string }) => void;
}

/** 联系方式是否为邮箱（新建账号要用它当登录邮箱） */
function contactEmail(contact: string | null | undefined): string | null {
  const value = (contact ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

export default function LinkOwnerDialog({ open, link, onClose, onBound }: Props) {
  const toast = useToast();
  const [mode, setMode] = useState<'bind' | 'create'>('bind');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const email = contactEmail(link?.contact);

  useEffect(() => {
    if (!open) return;
    setMode('bind');
    setKeyword('');
    setPickedId(null);
    setLoading(true);
    fetch('/api/console/users')
      .then((res) => (res.ok ? res.json() : { list: [] }))
      .then((data: { list?: UserOption[] }) => setUsers(Array.isArray(data.list) ? data.list : []))
      .catch(() => setUsers([]))
      .finally(() => setLoading(false));
  }, [open]);

  const filtered = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    const list = key
      ? users.filter(
          (user) =>
            user.username.toLowerCase().includes(key) ||
            (user.email ?? '').toLowerCase().includes(key)
        )
      : users;
    return list.slice(0, 50);
  }, [users, keyword]);

  async function submit() {
    if (!link || submitting) return;
    if (mode === 'bind' && !pickedId) {
      toast('请先选择要绑定的用户', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/links/${link.id}/owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'bind' ? { action: 'bind', userId: pickedId } : { action: 'create' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        owner?: { id: string; username: string };
      };
      if (!res.ok || !data.owner) {
        toast(data.error || '操作失败', 'error');
        return;
      }
      toast(mode === 'bind' ? `已绑定 ${data.owner.username}` : `已创建并关联 ${data.owner.username}`, 'success');
      onBound(data.owner);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="关联用户"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-bg-secondary px-4 py-2 text-sm font-bold text-fg transition-all duration-200 hover:bg-line/60 active:scale-95"
          >
            取消
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={submitting || (mode === 'create' && !email)}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-bold text-white transition-all duration-200 hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {mode === 'bind' ? '绑定' : '创建并发送邮件'}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-fg-muted">
          {link ? `${link.name} · ${link.contact || '未填写联系方式'}` : ''}
        </p>
        <div className="inline-flex rounded-md border border-line bg-bg-secondary p-0.5 text-xs font-medium">
          {(['bind', 'create'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`rounded px-3 py-1.5 transition-all duration-200 ${
                mode === key ? 'bg-bg text-fg shadow-sm' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {key === 'bind' ? '绑定已有用户' : '新建用户'}
            </button>
          ))}
        </div>

        {mode === 'bind' ? (
          <div className="space-y-2">
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索用户名或邮箱"
              className="w-full rounded border border-line bg-bg px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            <div className="max-h-64 overflow-y-auto rounded border border-line">
              {loading ? (
                <p className="px-3 py-4 text-xs text-fg-muted">加载中…</p>
              ) : filtered.length === 0 ? (
                <p className="px-3 py-4 text-xs text-fg-muted">没有匹配的用户</p>
              ) : (
                filtered.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => setPickedId(user.id)}
                    className={`flex w-full items-center gap-2 border-b border-line/60 px-3 py-2 text-left text-sm transition-colors duration-200 last:border-b-0 ${
                      pickedId === user.id ? 'bg-primary/10 text-primary' : 'hover:bg-bg-secondary'
                    }`}
                  >
                    <UserRound className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="min-w-0 flex-1 truncate">{user.username}</span>
                    <span className="min-w-0 max-w-[8rem] truncate text-xs text-fg-muted">{user.email ?? ''}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-line bg-bg-secondary/40 p-3 text-sm">
            {email ? (
              <>
                <p className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-primary" />
                  将使用 <span className="font-medium">{email}</span> 创建账号
                </p>
                <p className="text-xs text-fg-muted">
                  自动生成用户名与初始密码 创建后按「友链通过自动建号」模板发邮件告知 该邮箱已有账号时会提示改用绑定
                </p>
              </>
            ) : (
              <p className="text-amber-600">
                联系方式不是邮箱 无法新建用户 请先在编辑里把联系方式填写为邮箱
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
