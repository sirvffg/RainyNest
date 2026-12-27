-- DropTable
DROP TABLE "IpLocation";

-- AlterTable
ALTER TABLE "PageView" ADD COLUMN "location" TEXT;

-- AlterTable
ALTER TABLE "OnlineVisitor" ADD COLUMN "location" TEXT;
