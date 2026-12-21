// app/api/upload/route.ts — 全站唯一上传入口
// 通用附件：POST /api/upload
// 评论图片：POST /api/upload?scene=comment（旧路径 /api/comments/upload 保留为别名）
// 鉴权、类型嗅探、存储提供者、落盘与落库回滚统一由 lib/upload/handler.ts + service.ts 处理
import { NextRequest } from 'next/server';
import { handleUpload } from '@/lib/upload/handler';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const scene =
    new URL(req.url).searchParams.get('scene') === 'comment' ? 'comment' : 'attachment';
  return handleUpload(req, scene);
}
