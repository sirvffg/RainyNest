-- 邮件记录与可编辑模板
CREATE TABLE "MailLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scene" TEXT,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "provider" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "messageId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "MailLog_createdAt_idx" ON "MailLog"("createdAt");
CREATE INDEX "MailLog_scene_idx" ON "MailLog"("scene");

CREATE TABLE "MailTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scene" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "MailTemplate_scene_key" ON "MailTemplate"("scene");
