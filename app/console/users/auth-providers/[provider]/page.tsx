// app/console/users/auth-providers/[provider]/page.tsx — 认证方式详情 / 设置
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { getSiteSetting } from '@/lib/site';
import { buildAuthProviderState } from '../state';
import { isProviderKey, PROVIDER_MAP } from '../meta';
import AuthProviderDetailClient from './AuthProviderDetailClient';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ provider: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { provider } = await params;
  return {
    title: isProviderKey(provider) ? `${PROVIDER_MAP[provider].title} · 身份认证` : '身份认证',
  };
}

export default async function AuthProviderDetailPage({ params }: Params) {
  const { provider } = await params;
  if (!isProviderKey(provider)) notFound();
  const meta = PROVIDER_MAP[provider];

  const [session, site] = await Promise.all([auth(), getSiteSetting()]);
  const permissions = session?.user?.permissions ?? [];
  const canEdit = permissions.includes('*') || permissions.includes('settings:update');
  const state = buildAuthProviderState(site);

  // 非密钥字段下发当前值 密钥字段只下发是否已设置
  const values: Record<string, string> = {};
  const hasSecret: Record<string, boolean> = {};
  for (const field of meta.fields ?? []) {
    const raw = (site as Record<string, unknown>)[field.key];
    if (field.secret) {
      hasSecret[field.key] = Boolean(raw);
      values[field.key] = '';
    } else {
      values[field.key] = typeof raw === 'string' ? raw : '';
    }
  }

  return (
    <AuthProviderDetailClient
      providerKey={provider}
      canEdit={canEdit}
      initialValues={values}
      initialHasSecret={hasSecret}
      initialToggle={meta.toggleKey ? state.toggles[meta.toggleKey] : true}
      mailReady={state.mailReady}
      smsReady={state.smsReady}
    />
  );
}
