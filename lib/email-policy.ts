// 注册邮箱策略：QQ 邮箱纯数字、Gmail / Outlook 别名限制与规范化重复检测

/** 支持 + 标签别名的邮箱域名 */
export const PLUS_ALIAS_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
]);

/** Gmail 相关域名（统一下发并忽略点号） */
export const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

export function splitEmail(raw: string): { local: string; domain: string } | null {
  const email = (raw || '').trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;
  return { local: email.slice(0, at), domain: email.slice(at + 1) };
}

/**
 * 规范化邮箱用于重复账号判断
 * - Gmail / Googlemail：小写、googlemail 统一为 gmail、移除 + 及后续标签、移除点号
 * - Outlook / Hotmail / Live / MSN：小写、移除 + 及后续标签、保留点号
 * - 其他域名：仅小写
 */
export function canonicalizeEmail(raw: string): string {
  const parts = splitEmail(raw);
  if (!parts) return (raw || '').trim().toLowerCase();
  let { local, domain } = parts;
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (PLUS_ALIAS_DOMAINS.has(domain)) {
    const plus = local.indexOf('+');
    if (plus >= 0) local = local.slice(0, plus);
  }
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

export interface EmailPolicySettings {
  qqEmailDigitsOnly?: boolean | null;
  blockEmailPlusAlias?: boolean | null;
  blockGmailDotAlias?: boolean | null;
}

/** 校验注册邮箱格式策略，返回错误文案；null 表示通过 */
export function validateEmailPolicy(raw: string, policy: EmailPolicySettings): string | null {
  const parts = splitEmail(raw);
  if (!parts) return '邮箱格式不正确';
  const { local, domain } = parts;

  // QQ 邮箱仅允许纯数字 QQ 号
  if (policy.qqEmailDigitsOnly && domain === 'qq.com' && !/^\d+$/.test(local)) {
    return 'QQ 邮箱仅允许纯数字 QQ 号';
  }

  // 禁止 Gmail / Outlook 等域名的 + 标签别名
  if (policy.blockEmailPlusAlias && PLUS_ALIAS_DOMAINS.has(domain) && local.includes('+')) {
    return '该邮箱域名不允许使用 + 别名邮箱';
  }

  // 禁止 Gmail 点号变体
  if (policy.blockGmailDotAlias && GMAIL_DOMAINS.has(domain) && local.includes('.')) {
    return 'Gmail 邮箱不允许包含点号';
  }

  return null;
}
