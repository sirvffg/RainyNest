-- 邮件 / 短信统一发送记录：MailLog 并表为 NotifyLog
CREATE TABLE "NotifyLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "channel" TEXT NOT NULL,
    "scene" TEXT,
    "target" TEXT NOT NULL,
    "subject" TEXT,
    "provider" TEXT,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "messageId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 保留历史邮件记录
INSERT INTO "NotifyLog" ("id", "channel", "scene", "target", "subject", "provider", "status", "error", "messageId", "createdAt")
SELECT "id", 'MAIL', "scene", "to", "subject", "provider", "status", "error", "messageId", "createdAt" FROM "MailLog";

DROP TABLE "MailLog";

CREATE INDEX "NotifyLog_createdAt_idx" ON "NotifyLog"("createdAt");
CREATE INDEX "NotifyLog_channel_idx" ON "NotifyLog"("channel");
CREATE INDEX "NotifyLog_scene_idx" ON "NotifyLog"("scene");
