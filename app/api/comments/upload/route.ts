// app/api/comments/upload/route.ts — 评论图片上传（统一入口的历史别名）
// 真正的实现只有一份：lib/upload/handler.ts；评论场景请使用 /api/upload?scene=comment
import { NextRequest } from 'next/server';
import { handleUpload } from '@/lib/upload/handler';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  return handleUpload(req, 'comment');
}
