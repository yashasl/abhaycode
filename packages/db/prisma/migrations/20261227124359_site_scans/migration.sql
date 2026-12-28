-- CreateEnum
CREATE TYPE "SiteScanStatus" AS ENUM ('queued', 'running', 'completed', 'stopped', 'failed');

-- CreateTable
CREATE TABLE "SiteScan" (
    "id" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "status" "SiteScanStatus" NOT NULL DEFAULT 'queued',
    "address" TEXT,
    "limits" JSONB NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "responseMs" INTEGER,
    "reason" TEXT,
    "stopRequestedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteScan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SiteScan_siteId_createdAt_idx" ON "SiteScan"("siteId", "createdAt");

-- AddForeignKey
ALTER TABLE "SiteScan" ADD CONSTRAINT "SiteScan_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only one active scan of a host at a time, in any project.
CREATE UNIQUE INDEX "SiteScan_one_active_per_host" ON "SiteScan" ("host") WHERE "status" IN ('queued', 'running');
