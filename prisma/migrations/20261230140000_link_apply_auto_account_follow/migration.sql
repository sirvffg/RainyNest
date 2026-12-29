-- 自动建号跟随「申请需要验证联系方式」：联系方式验证关闭的站点同步关掉建号
-- SQLite 不支持 ALTER COLUMN SET DEFAULT，字段默认值保持 true，运行时以「联系方式验证 + 本开关」同时开启为准
UPDATE "SiteSetting" SET "linkApplyAutoCreateAccount" = false WHERE "linkApplyRequireContact" = false;
