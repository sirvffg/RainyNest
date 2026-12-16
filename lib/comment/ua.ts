// lib/comment/ua.ts — 从 User-Agent 粗解析浏览器与系统（前后端共用，纯函数）
export interface UaInfo {
  browser: string;
  os: string;
  label: string;
}

/** 只取主版本号，够后台辨认即可，不做完整 UA 解析库 */
export function describeUserAgent(ua: string | null | undefined): UaInfo {
  const value = (ua || '').trim();
  if (!value) return { browser: '未知', os: '未知', label: '未知' };

  let browser = '';
  // 顺序有讲究：微信、QQ、Edge、Opera 的 UA 都含 Chrome
  const wechat = /MicroMessenger\/([\d.]+)/.exec(value);
  const qq = /QQBrowser\/([\d.]+)/.exec(value);
  const edge = /Edg(?:e|A|iOS)?\/([\d.]+)/.exec(value);
  const opera = /OPR\/([\d.]+)/.exec(value);
  const chrome = /Chrome\/([\d.]+)/.exec(value);
  const firefox = /Firefox\/([\d.]+)/.exec(value);
  const safari = /Version\/([\d.]+).*Safari/.exec(value);

  if (wechat) browser = `微信 ${wechat[1].split('.')[0]}`;
  else if (qq) browser = `QQ浏览器 ${qq[1].split('.')[0]}`;
  else if (edge) browser = `Edge ${edge[1].split('.')[0]}`;
  else if (opera) browser = `Opera ${opera[1].split('.')[0]}`;
  else if (chrome) browser = `Chrome ${chrome[1].split('.')[0]}`;
  else if (firefox) browser = `Firefox ${firefox[1].split('.')[0]}`;
  else if (safari) browser = `Safari ${safari[1].split('.')[0]}`;
  else browser = '未知浏览器';

  let os = '未知系统';
  if (/Windows NT 10\.0/.test(value)) os = 'Windows 10/11';
  else if (/Windows NT 6\.3/.test(value)) os = 'Windows 8.1';
  else if (/Windows NT 6\.1/.test(value)) os = 'Windows 7';
  else if (/Windows/.test(value)) os = 'Windows';
  else if (/iPhone|iPad|iPod/.test(value)) os = 'iOS';
  else if (/Android/.test(value)) os = 'Android';
  else if (/Mac OS X/.test(value)) os = 'macOS';
  else if (/Linux/.test(value)) os = 'Linux';

  return { browser, os, label: `${browser} · ${os}` };
}
