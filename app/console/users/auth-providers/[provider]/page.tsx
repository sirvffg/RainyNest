// app/console/users/auth-providers/[provider]/page.tsx — 认证方式详情 / 设置
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { auth } from '@/lib/auth';
import { db } from '@/lib/prisma';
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
    } else if (field.type === 'switch') {
      values[field.key] = raw === true ? 'true' : 'false';
    } else if (typeof raw === 'string') {
      values[field.key] = raw;
    } else {
      values[field.key] = field.defaultValue ?? '';
    }
  }

  // 角色下拉：供 LDAP 自动创建默认角色选择 排除超级管理员
  const needsRoles = (meta.fields ?? []).some((field) => field.optionsSource === 'roles');
  const roleOptions = needsRoles
    ? (
        await db.role.findMany({
          select: { name: true, displayName: true },
          orderBy: { createdAt: 'asc' },
        })
      )
        .filter((role) => role.name !== 'administrator')
        .map((role) => ({ value: role.name, label: `${role.displayName}（${role.name}）` }))
    : [];

  return (
    <AuthProviderDetailClient
      providerKey={provider}
      canEdit={canEdit}
      initialValues={values}
      initialHasSecret={hasSecret}
      initialToggle={meta.toggleKey ? state.toggles[meta.toggleKey] : true}
      mailReady={state.mailReady}
      smsReady={state.smsReady}
      roleOptions={roleOptions}
    />
  );
}
