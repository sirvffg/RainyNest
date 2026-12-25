-- 初始化保留用户名名单（仅当未配置时写入 管理员后续可自行修改或清空）
UPDATE "SiteSetting"
SET "reservedUsernames" = 'admin,administrator,root,system,superuser,guest,test,demo,user,backup,ftp,www,manager,support,service,api'
WHERE "reservedUsernames" IS NULL OR TRIM("reservedUsernames") = '';
