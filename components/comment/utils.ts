// components/comment/utils.ts — 评论前端工具（UA 解析、时间、剪贴板、编辑器插入）
export function parseUa(ua?: string | null): { browser: string; os: string; device: string } {
  const str = ua || '';
  if (!str) return { browser: '未知', os: '未知', device: '桌面端' };

  const browser =
    /Edg\//.test(str) ? 'Edge'
    : /OPR\//.test(str) ? 'Opera'
    : /Firefox\//.test(str) ? 'Firefox'
    : /Chrome\//.test(str) ? 'Chrome'
    : /Safari\//.test(str) ? 'Safari'
    : /MicroMessenger/.test(str) ? '微信'
    : '其他';

  const os =
    /Windows NT/.test(str) ? 'Windows'
    : /Android/.test(str) ? 'Android'
    : /iPhone|iPad|iPod/.test(str) ? 'iOS'
    : /Mac OS X/.test(str) ? 'macOS'
    : /Linux/.test(str) ? 'Linux'
    : '其他';

  const device = /Mobile|Android|iPhone/.test(str)
    ? '移动端'
    : /iPad|Tablet/.test(str)
      ? '平板'
      : '桌面端';

  return { browser, os, device };
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const diff = Date.now() - then;
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return formatDateTime(iso).slice(0, 10);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const COMMENT_EMOJIS = [
  '😀', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊',
  '😍', '🥰', '😘', '😎', '🤔', '🤨', '😐', '🙄', '😴', '😮',
  '😢', '😭', '😤', '😡', '🤯', '🥳', '🤗', '🤫', '🤭', '🫡',
  '👍', '👎', '👌', '✌️', '🤝', '👏', '🙏', '💪', '👀', '🫶',
  '❤️', '💔', '💯', '🔥', '✨', '🎉', '🎊', '🌈', '☀️', '🌙',
  '🍀', '🌸', '🍂', '❄️', '☕', '🍺', '🍰', '🚀', '⚡', '💡',
];
