'use client';

// app/console/links/applications/page.tsx — 友链申请审核（独立页面）
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import ToastProvider, { useToast } from '@/components/admin/Toast';
import LinkApplicationsModal from '@/components/admin/link/LinkApplicationsModal';

export default function LinkApplicationsPage() {
  return (
    <ToastProvider>
      <ApplicationsContent />
    </ToastProvider>
  );
}

function ApplicationsContent() {
  const toast = useToast();
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  // 返回入口渲染到控制台 header 右侧，与其它列表页一致
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setHeaderSlot(document.getElementById('console-header-actions'));
  }, []);

  useEffect(() => {
    fetch('/api/links/groups', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : { list: [] }))
      .then((data) => setGroups(Array.isArray(data?.list) ? data.list : []))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-4">
      {headerSlot &&
        createPortal(
          <Link
            href="/console/links"
            className="inline-flex items-center gap-1.5 rounded border border-line px-3 py-1.5 text-xs text-fg-muted transition-all duration-200 hover:border-primary/40 hover:text-primary active:scale-95"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回友链
          </Link>,
          headerSlot
        )}

      <LinkApplicationsModal
        variant="page"
        groups={groups}
        onChanged={(message) => toast(message)}
        onError={(message) => toast(message, 'error')}
      />
    </div>
  );
}
