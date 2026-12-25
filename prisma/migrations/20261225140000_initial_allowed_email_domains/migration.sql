-- 初始化常用邮箱域名白名单（仅当未配置时写入 留空可解除限制 管理员后续可自行增删）
UPDATE "SiteSetting"
SET "allowedEmailDomains" = 'qq.com,foxmail.com,vip.qq.com,163.com,126.com,vip.163.com,vip.126.com,188.com,yeah.net,sina.com,sina.cn,sohu.com,189.cn,139.com,aliyun.com,gmail.com,outlook.com,hotmail.com,live.com,msn.com,icloud.com,me.com,yahoo.com,proton.me,protonmail.com'
WHERE "allowedEmailDomains" IS NULL;
