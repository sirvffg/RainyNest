'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { AlertCircle, ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';

export default function SocialBridgeClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const startedRef = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const ticket = searchParams.get('ticket') || '';
    if (!ticket) {
      setFailed(true);
      return;
    }
    signIn('social-bridge', { ticket, redirect: false, callbackUrl: '/' })
      .then((res) => {
        if (res?.ok) {
          router.replace(res.url || '/');
        } else {
          setFailed(true);
        }
      })
      .catch(() => setFailed(true));
  }, [router, searchParams]);

  return (
    <div className="anim-fade-in-up flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-bg p-7 text-center shadow-sm">
        {failed ? (
          <>
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-500">
              <AlertCircle className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-base font-semibold">第三方登录未完成</h1>
            <p className="mt-2 text-xs leading-relaxed text-fg-muted">
              该第三方账号尚未绑定本地账号或状态不可用 请先使用本地账号登录后在个人中心绑定对应身份 或联系管理员
            </p>
            <Link
              href="/signin"
              className="liquid-btn liquid-btn-sm mt-5 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="h-4 w-4" />
              返回登录
            </Link>
          </>
        ) : (
          <>
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ShieldCheck className="h-6 w-6" />
            </span>
            <h1 className="mt-4 flex items-center justify-center gap-2 text-base font-semibold">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              正在完成登录
            </h1>
            <p className="mt-2 text-xs text-fg-muted">正在校验第三方身份并建立会话 请稍候</p>
          </>
        )}
      </div>
    </div>
  );
}
