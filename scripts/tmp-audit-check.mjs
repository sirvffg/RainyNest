// 临时脚本：验证用户审计写入链路（跑完即删）
import { PrismaClient } from '@prisma/client';
import { encode } from '@auth/core/jwt';
import { randomBytes } from 'node:crypto';

const db = new PrismaClient();
const BASE = 'http://localhost:3000';

const admin = await db.user.findUnique({ where: { username: 'admin' }, select: { id: true } });
const sessionToken = randomBytes(24).toString('hex');
await db.session.create({
  data: {
    userId: admin.id,
    token: sessionToken,
    userAgent: 'tmp-audit-check',
    loginMethod: 'password',
    expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
  },
});
const jwt = await encode({
  token: {
    sub: admin.id,
    username: 'admin',
    roles: ['administrator'],
    permissions: ['*'],
    sessionToken,
    permSyncedAt: Date.now(),
  },
  secret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
  salt: 'authjs.session-token',
});
const cookie = `authjs.session-token=${jwt}`;
const username = `auditcheck${Date.now().toString(36)}`;

// 新建
const createRes = await fetch(`${BASE}/api/console/users`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie },
  body: JSON.stringify({
    username,
    displayName: '审计校验',
    email: `${username}@example.com`,
    password: 'Test123456',
  }),
});
const created = await createRes.json().catch(() => null);
console.log('POST', createRes.status, created?.username ?? created?.error);

// 编辑（改用例触发 update 审计）
if (created?.id) {
  const putRes = await fetch(`${BASE}/api/console/users/${created.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ displayName: '审计校验改', status: 'ENABLED', roleIds: [] }),
  });
  console.log('PUT', putRes.status);

  // 删除
  const delRes = await fetch(`${BASE}/api/console/users/${created.id}`, {
    method: 'DELETE',
    headers: { cookie },
  });
  console.log('DELETE', delRes.status);
}

// 审计列表接口
const listRes = await fetch(`${BASE}/api/console/users/audit?page=1&pageSize=10`, { headers: { cookie } });
const listData = await listRes.json().catch(() => null);
console.log('AUDIT API', listRes.status, 'total=', listData?.total);
console.log('ROWS', JSON.stringify(listData?.list?.slice(0, 5)));

// 清理测试审计记录与会话
await db.userAuditLog.deleteMany({ where: { targetName: username } });
await db.userAuditLog.deleteMany({ where: { actorName: 'admin', targetName: null, action: 'batch' } });
await db.session.delete({ where: { token: sessionToken } }).catch(() => {});
await db.$disconnect();
