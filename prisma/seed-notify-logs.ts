// prisma/seed-notify-logs.ts — 通知记录测试数据（用真实邮件模板 + 外壳渲染，与邮箱内容一致）
// 运行：npx tsx prisma/seed-notify-logs.ts
import { PrismaClient } from '@prisma/client';
import {
  MAIL_TEMPLATE_DEFS,
  MAIL_LAYOUT_SCENE,
  DEFAULT_MAIL_LAYOUT,
  composeMailHtml,
  fillTemplate,
} from '../lib/notify/template-data';

const db = new PrismaClient();

interface LogRow {
  channel: 'MAIL' | 'SMS';
  scene: string | null;
  target: string;
  subject: string | null;
  body: string | null;
  provider: string;
  status: 'SENT' | 'FAILED';
  error?: string | null;
  messageId?: string | null;
  createdAt: Date;
}

function daysAgo(d: number, h = 0, m = 0): Date {
  const t = new Date();
  t.setDate(t.getDate() - d);
  t.setHours(h, m, Math.floor(Math.random() * 60), 0);
  return t;
}

function rand<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** 短信模板变量有长度限制，标题超长时截断（与 lib/notify 的 clip 一致） */
function clip(text: string, max = 18): string {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

const TITLES = [
  '如何从零搭建一个博客系统',
  'Next.js App Router 实战总结',
  '前端性能优化的 10 个要点',
  '我的 2024 年终总结',
  'TypeScript 类型体操入门',
  'Docker 容器化部署全流程',
  'RSS 订阅还有人用吗',
];
const COMMENTS = [
  '写得很清楚 跟着一步步做终于跑起来了 感谢分享',
  '这个方案和我在生产环境用的基本一致 补充一点 记得把缓存也一起清掉',
  '想请教一下 这里如果换成 SSR 会有什么坑吗',
  '排版很舒服 收藏了慢慢看',
];
const NAMES = ['雨天小站', '林间轻语', '代码角落', 'Aurora Blog', '小破站', '云落笔记', '南风知我意'];
const REPLIERS = ['站长', '林间小雨', '清风徐来', 'Alex Chen'];
const AUTHORS = ['林间小雨', '清风徐来', 'Alex Chen', '访客_5f3a'];
const NOTES = [
  '站点内容与原站点定位不一致 请调整后重新提交',
  '站点暂时无法访问 恢复后可以重新申请',
];

const MAIL_TARGETS = [
  'admin@rainynest.com',
  'hello@example.com',
  'visitor@outlook.com',
  'test-user@gmail.com',
  'friend-site@qq.com',
  'webmaster@aurora.dev',
];
const PHONE_TARGETS = ['13800138000', '15912345678', '18699887766', '13711223344', '15066778899'];

const ERRORS = [
  'Connection refused 127.0.0.1:465',
  'SMTP authentication failed',
  'Mailbox not found bounce',
  'Timeout after 30s',
  'Remote end closed connection',
  'Invalid phone number format',
  'Provider rate limit exceeded',
  'SMS template not approved',
];

/** 与 lib/notify/index.ts 的 buildMailVars 保持一致，保证渲染结果就是真实邮件内容 */
function buildVars(scene: string, siteName: string, siteUrl: string): Record<string, string> {
  const base = { siteName, siteUrl };
  const title = rand(TITLES);
  const url = `${siteUrl}/posts/${Math.random().toString(36).slice(2, 10)}`;
  switch (scene) {
    case 'code':
      return { ...base, code: String(Math.floor(100000 + Math.random() * 900000)) };
    case 'comment-approved':
      return { ...base, title, content: rand(COMMENTS), url };
    case 'comment-reply':
      return { ...base, title, replier: rand(REPLIERS), content: rand(COMMENTS), url };
    case 'new-comment':
      return {
        ...base,
        title,
        author: rand(AUTHORS),
        content: rand(COMMENTS),
        pendingText: '新评论待审核',
        url,
      };
    case 'link-application':
      return {
        ...base,
        name: rand(NAMES),
        url: `https://${Math.random().toString(36).slice(2, 8)}.example`,
        reviewUrl: `${siteUrl}/console/links?tab=applications`,
      };
    case 'link-application-approved':
      return {
        ...base,
        name: rand(NAMES),
        url: `https://${Math.random().toString(36).slice(2, 8)}.example`,
        linksUrl: `${siteUrl}/links`,
      };
    case 'link-application-rejected':
      return {
        ...base,
        name: rand(NAMES),
        url: `https://${Math.random().toString(36).slice(2, 8)}.example`,
        note: rand(NOTES),
      };
    case 'test':
    default:
      return base;
  }
}

/** 短信服务商模板固定变量：验证码只有 code，通知只有 name / url */
function buildSmsVars(scene: string, vars: Record<string, string>, siteUrl: string) {
  if (scene === 'code') return { code: vars.code };
  const label = vars.name || vars.title || '';
  return { name: clip(label), url: clip(vars.url || siteUrl, 40) };
}

async function main() {
  // 站点信息与后台模板覆盖：让测试数据与当前真实配置一致
  const site = await db.siteSetting.findUnique({ where: { id: 'default' } });
  const siteName = site?.title || 'RainyNest';
  const siteUrl = (site?.url || 'https://rainynest.example').replace(/\/$/, '');

  const overrides = new Map(
    (await db.mailTemplate.findMany()).map((r) => [r.scene, { subject: r.subject, html: r.html }])
  );
  const layout = overrides.get(MAIL_LAYOUT_SCENE)?.html?.trim() || DEFAULT_MAIL_LAYOUT;

  console.log(`[Seed-NotifyLogs] 站点：${siteName} ${siteUrl}`);
  console.log(`[Seed-NotifyLogs] 模板来源：${overrides.size > 0 ? '后台自定义 + 默认' : '默认模板'}，外壳：${layout === DEFAULT_MAIL_LAYOUT ? '默认' : '自定义'}`);

  const rows: LogRow[] = [];

  for (let d = 9; d >= 0; d--) {
    const count = 4 + Math.floor(Math.random() * 9);
    for (let i = 0; i < count; i++) {
      const channel: 'MAIL' | 'SMS' = Math.random() > 0.22 ? 'MAIL' : 'SMS';
      const def = rand(MAIL_TEMPLATE_DEFS);
      const scene = def.scene;
      const isSms = channel === 'SMS';
      const status: 'SENT' | 'FAILED' = Math.random() > 0.85 ? 'FAILED' : 'SENT';

      const vars = buildVars(scene, siteName, siteUrl);
      const custom = overrides.get(scene);

      const subject = isSms
        ? scene === 'code'
          ? '验证码模板'
          : '通知模板'
        : fillTemplate(custom?.subject || def.subject, vars);

      // 邮件正文 = 模板正文 + 统一外壳，与 lib/notify 渲染结果一致
      const body = isSms
        ? JSON.stringify(buildSmsVars(scene, vars, siteUrl))
        : composeMailHtml(fillTemplate(custom?.html || def.html, vars).trim(), layout, {
            siteName,
            siteUrl,
          });

      rows.push({
        channel,
        scene,
        target: isSms ? rand(PHONE_TARGETS) : rand(MAIL_TARGETS),
        subject,
        body,
        provider: isSms
          ? rand(['aliyun', 'tencent'])
          : rand(['smtp', 'aliyun', 'tencent', 'api']),
        status,
        error: status === 'FAILED' ? rand(ERRORS) : null,
        messageId: status === 'SENT' ? `msg_${Math.random().toString(36).slice(2, 14)}` : null,
        createdAt: daysAgo(d, 8 + Math.floor(Math.random() * 14), Math.floor(Math.random() * 60)),
      });
    }
  }

  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const deleted = await db.notifyLog.deleteMany({});
  console.log(`[Seed-NotifyLogs] 已清空 ${deleted.count} 条旧记录`);

  const result = await db.notifyLog.createMany({ data: rows });
  console.log(`[Seed-NotifyLogs] ✓ 已插入 ${result.count} 条`);

  const stats = await db.notifyLog.groupBy({
    by: ['channel', 'status'],
    _count: { channel: true },
  });
  console.log('[Seed-NotifyLogs] 通道/状态分布:');
  for (const s of stats) {
    console.log(`  ${s.channel} / ${s.status.padEnd(6)} : ${s._count.channel}`);
  }

  const sample = rows.find((r) => r.channel === 'MAIL' && r.scene === 'comment-reply');
  if (sample) {
    console.log(`\n[Seed-NotifyLogs] 示例主题: ${sample.subject}`);
    console.log(`[Seed-NotifyLogs] 示例正文长度: ${sample.body?.length ?? 0} 字符（含外壳）`);
  }
}

main()
  .catch((e) => {
    console.error('[Seed-NotifyLogs] ✗ 失败:', e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
