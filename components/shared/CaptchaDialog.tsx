'use client';

// components/shared/CaptchaDialog.tsx — 人机验证弹窗与动作闸门
// 场景启用人机验证时点击按钮后弹出弹窗，确认后携带验证结果执行原动作；未启用时直接执行
// 弹窗内仍复用全站唯一的 CaptchaField 渲染验证码，不重复实现验证逻辑
import { useCallback, useRef, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import Modal from '@/components/admin/Modal';
import CaptchaField, { type CaptchaPayload } from '@/components/shared/CaptchaField';

export type CaptchaScene = 'link-apply' | 'comment' | 'login' | 'register' | 'forgot-password';

interface Props {
  open: boolean;
  scene: CaptchaScene;
  confirmText?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (payload: CaptchaPayload) => void;
}

export default function CaptchaDialog({
  open,
  scene,
  confirmText = '确认',
  busy = false,
  onCancel,
  onConfirm,
}: Props) {
  const [payload, setPayload] = useState<CaptchaPayload>({});
  // 图形验证码需输入内容 Turnstile 需拿到 token；场景在弹窗内变为关闭时直接放行
  const ready =
    payload.enabled === false || Boolean(payload.code?.trim()) || Boolean(payload.turnstileToken);

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onCancel}
      title="安全验证"
      maxWidth="max-w-sm"
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded border border-line px-4 py-2 text-sm transition-all duration-200 hover:bg-bg-secondary active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => onConfirm(payload)}
            disabled={busy || !ready}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-primary-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busy ? '处理中' : confirmText}
          </button>
        </div>
      }
    >
      <p className="mb-3 flex items-center gap-1.5 text-xs text-fg-muted">
        <ShieldCheck className="h-3.5 w-3.5 text-primary" />
        请完成人机验证后继续操作
      </p>
      <CaptchaField scene={scene} onChange={setPayload} />
    </Modal>
  );
}

type CaptchaAction = (payload: CaptchaPayload) => void | Promise<void>;

/** 动作闸门：点击按钮时先探测场景是否启用人机验证 启用则弹窗 确认后执行动作 */
export function useCaptchaGate(scene: CaptchaScene) {
  const [open, setOpen] = useState(false);
  const [gateKey, setGateKey] = useState(0);
  const [confirmText, setConfirmText] = useState('确认');
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<CaptchaAction | null>(null);
  const probingRef = useRef(false);

  const request = useCallback(
    async (action: CaptchaAction, label = '确认') => {
      if (probingRef.current) return;
      probingRef.current = true;
      let enabled = false;
      try {
        const res = await fetch(`/api/captcha?scene=${encodeURIComponent(scene)}&probe=1`, {
          cache: 'no-store',
        });
        const data = await res.json().catch(() => null);
        enabled = Boolean(res.ok && data?.enabled);
      } catch {
        enabled = false;
      } finally {
        probingRef.current = false;
      }
      if (!enabled) {
        await action({ enabled: false });
        return;
      }
      pendingRef.current = action;
      setConfirmText(label);
      // 递增 key 让弹窗每次打开都是全新状态 避免复用上一次的验证结果
      setGateKey((k) => k + 1);
      setOpen(true);
    },
    [scene]
  );

  const cancel = useCallback(() => {
    if (busy) return;
    setOpen(false);
    pendingRef.current = null;
  }, [busy]);

  const confirm = useCallback(
    async (payload: CaptchaPayload) => {
      const action = pendingRef.current;
      if (!action || busy) return;
      setBusy(true);
      try {
        await action(payload);
      } finally {
        setBusy(false);
        setOpen(false);
        pendingRef.current = null;
      }
    },
    [busy]
  );

  const dialog = (
    <CaptchaDialog
      key={gateKey}
      open={open}
      scene={scene}
      confirmText={confirmText}
      busy={busy}
      onCancel={cancel}
      onConfirm={confirm}
    />
  );

  return { request, dialog };
}
