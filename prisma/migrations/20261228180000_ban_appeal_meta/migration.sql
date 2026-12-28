-- 申诉记录补充展示字段：封禁原因快照与 IP 归属地
-- 封禁解除后 BanAppeal 仍能显示当时的封禁原因，后台无需再回查

ALTER TABLE "BanAppeal" ADD COLUMN "banReason" TEXT;
ALTER TABLE "BanAppeal" ADD COLUMN "location" TEXT;
