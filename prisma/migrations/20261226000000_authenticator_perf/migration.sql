-- 登录校验按 userId + verifiedAt 查询验证器 增加联合索引保证读取速度
CREATE INDEX "AuthenticatorCredential_userId_verifiedAt_idx" ON "AuthenticatorCredential"("userId", "verifiedAt");
