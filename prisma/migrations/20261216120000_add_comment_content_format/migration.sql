-- 评论内容格式：历史默认 markdown，富文本编辑器提交 html
ALTER TABLE "Comment" ADD COLUMN "contentFormat" TEXT NOT NULL DEFAULT 'markdown';
