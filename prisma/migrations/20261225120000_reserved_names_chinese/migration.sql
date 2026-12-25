-- 保留用户名与显示名称补充中文初始名单（已有名单时追加 不重复写入）
UPDATE "SiteSetting"
SET "reservedUsernames" = TRIM(
  "reservedUsernames" || char(10) ||
  '管理员,超级管理员,系统管理员,超级用户,站长,官方,官方账号,管理,版主,系统,游客,访客,测试,演示,示例,用户,会员,匿名,备份,客服,支持,服务,经理,接口,机器人,助手'
)
WHERE "reservedUsernames" IS NOT NULL
  AND TRIM("reservedUsernames") <> ''
  AND "reservedUsernames" NOT LIKE '%管理员%';
