-- DropIndex
DROP INDEX IF EXISTS "PageView_uniqueKey_key";

-- AlterTable（删除从未写入的死列，减小行宽与索引维护成本）
ALTER TABLE "PageView" DROP COLUMN "uniqueKey";
ALTER TABLE "PageView" DROP COLUMN "duration";
ALTER TABLE "PageView" DROP COLUMN "device";
