-- IP 归属地缓存：本地 ip2region 查询结果落库，同一 IP 只解析一次
CREATE TABLE "IpLocation" (
    "ip" TEXT NOT NULL PRIMARY KEY,
    "country" TEXT,
    "region" TEXT,
    "city" TEXT,
    "isp" TEXT,
    "location" TEXT,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "IpLocation_updatedAt_idx" ON "IpLocation"("updatedAt");
