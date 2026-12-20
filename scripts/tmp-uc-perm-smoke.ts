// 临时脚本：验证访客用户与作者在个人中心的权限拦截（执行后删除）
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const db = new PrismaClient();
const BASE = 'http://localhost:3000';
const PASSWORD = 'Test123456';

type Jar = Record<string, string>;

function saveCookies(jar: Jar, res: Response) {
  const list = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  for (const raw of list) {
    const pair = raw.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx)] = pair.slice(idx + 1);
  }
}

async function req(jar: Jar, path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
    },
    redirect: 'manual',
  });
  saveCookies(jar, res);
  return res;
}

async function login(username: string): Promise<Jar> {
  const jar: Jar = {};
  const csrfRes = await req(jar, '/api/auth/csrf');
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const res = await req(jar, '/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      csrfToken,
      username,
      password: PASSWORD,
      callbackUrl: `${BASE}/uc`,
    }).toString(),
  });
  if (res.status >= 400) throw new Error(`login ${username} failed: ${res.status}`);
  return jar;
}

async function upsertUser(username: string, displayName: string, roleName: string) {
  const user = await db.user.upsert({
    where: { username },
    update: { status: 'ENABLED' },
    create: {
      username,
      displayName,
      email: `${username}@example.com`,
      emailVerified: new Date(),
      passwordHash: await bcrypt.hash(PASSWORD, 10),
      status: 'ENABLED',
    },
  });
  const role = await db.role.findUnique({ where: { name: roleName } });
  await db.userRole.deleteMany({ where: { userId: user.id } });
  if (role) await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  return user;
}

async function main() {
  const viewer = await upsertUser('uc_viewer_smoke', '访客冒烟', 'viewer');
  const author = await upsertUser('uc_author_smoke', '作者冒烟', 'author');

  const viewerJar = await login('uc_viewer_smoke');
  const profile = await req(viewerJar, '/uc/profile');
  const profileHtml = await profile.text();
  console.log('viewer /uc/profile:', profile.status, 'nav-posts-hidden:', !profileHtml.includes('href="/uc/posts"'));

  const posts = await req(viewerJar, '/uc/posts');
  const postsHtml = await posts.text();
  console.log('viewer /uc/posts:', posts.status, 'forbidden:', postsHtml.includes('无法访问文章管理'));

  const newPost = await req(viewerJar, '/uc/posts/new');
  const newHtml = await newPost.text();
  console.log('viewer /uc/posts/new:', newPost.status, 'forbidden:', newHtml.includes('无法创建文章'));

  const api = await req(viewerJar, '/api/uc/posts');
  console.log('viewer /api/uc/posts:', api.status);

  const authorJar = await login('uc_author_smoke');
  const aPosts = await req(authorJar, '/uc/posts');
  const aPostsHtml = await aPosts.text();
  console.log('author /uc/posts:', aPosts.status, 'ok:', aPostsHtml.includes('我的文章'));

  const aNew = await req(authorJar, '/uc/posts/new');
  const aNewHtml = await aNew.text();
  console.log('author /uc/posts/new:', aNew.status, 'ok:', aNewHtml.includes('新建文章'));

  const aApi = await req(authorJar, '/api/uc/posts');
  console.log('author /api/uc/posts:', aApi.status);

  // 清理
  await db.user.deleteMany({ where: { id: { in: [viewer.id, author.id] } } });
}

main()
  .catch((err) => {
    console.error('SMOKE ERROR', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.user.deleteMany({ where: { username: { in: ['uc_viewer_smoke', 'uc_author_smoke'] } } });
    await db.$disconnect();
    console.log('cleanup done');
  });
