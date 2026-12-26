// app/api/comments/config/route.ts — 评论公开配置（不含任何密钥），匿名可访问
// 公开原因：前台评论组件需要读取配置才能渲染表单；返回值经过白名单裁剪
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { hasPermission } from '@/lib/api-auth';
import { getCommentConfig, buildPublicCommentConfig, isCommentsEnabled } from '@/lib/comment/config';

export async function GET() {
  const session = await auth();
  const config = await getCommentConfig();
  const viewer = session?.user ?? null;
  return NextResponse.json({
    config: buildPublicCommentConfig(config, viewer, await isCommentsEnabled()),
    viewer: {
      loggedIn: Boolean(viewer?.id),
      name: viewer?.name ?? null,
      canManage: hasPermission(session, 'comment:approve') || hasPermission(session, 'comment:delete'),
    },
  });
}
