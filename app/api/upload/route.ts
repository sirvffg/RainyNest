// app/api/upload/route.ts — 全站唯一上传入口
// 通用附件：POST /api/upload
// 评论图片：POST /api/upload?scene=comment（旧路径 /api/comments/upload 保留为别名）
// 场景归档：?scene=gallery|friend_link|moment|post 决定本地根目录库下的固定子目录
// 鉴权、类型嗅探、存储提供者、落盘与落库回滚统一由 lib/upload/handler.ts + service.ts 处理
import { NextRequest } from 'next/server';
import { handleUpload } from '@/lib/upload/handler';
import type { UploadScene } from '@/lib/upload/service';

export const runtime = 'nodejs';

const CONSOLE_SCENES: UploadScene[] = ['attachment', 'gallery', 'friend_link', 'moment', 'post'];

export async function POST(req: NextRequest) {
  const raw = new URL(req.url).searchParams.get('scene');
  if (raw === 'comment') return handleUpload(req, 'comment');
  const scene = CONSOLE_SCENES.find((item) => item === raw) ?? 'attachment';
  return handleUpload(req, scene);
}
