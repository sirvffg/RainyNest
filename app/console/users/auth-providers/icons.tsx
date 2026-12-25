// 认证方式图标映射（lucide 图标 不使用 emoji）
import {
  Chrome,
  Fingerprint,
  Github,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ProviderKey } from './meta';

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
  oauth2: Globe,
};
