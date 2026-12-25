// 认证方式图标映射（lucide 图标 不使用 emoji）
import {
  AtSign,
  Briefcase,
  Building2,
  Chrome,
  Cloud,
  Fingerprint,
  Github,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  MessageSquare,
  Send,
  Server,
  Share2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { BRAND_AUTH_ICONS } from '@/lib/brand-icons';
import type { ProviderKey } from './meta';

/** 优先使用平台品牌 SVG 图标 未提供品牌图的回退到 lucide 图标 */
export function ProviderIcon({
  providerKey,
  className,
}: {
  providerKey: ProviderKey;
  className?: string;
}) {
  const brand = BRAND_AUTH_ICONS[providerKey];
  if (brand) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img src={brand} alt="" className={className} />
    );
  }
  const Icon = PROVIDER_ICONS[providerKey];
  return <Icon className={className} />;
}

export const PROVIDER_ICONS: Record<ProviderKey, LucideIcon> = {
  password: Lock,
  passkey: Fingerprint,
  authenticator: KeyRound,
  'two-factor': ShieldCheck,
  'email-code': Mail,
  'sms-code': Smartphone,
  ldap: Server,
  github: Github,
  google: Chrome,
  wechat: MessageCircle,
  'wechat-mp': MessageSquare,
  wecom: Building2,
  'wecom-third': Briefcase,
  qq: Send,
  dingtalk: MessageCircle,
  feishu: Share2,
  baidu: Globe,
  weibo: AtSign,
  aliyun: Cloud,
};
