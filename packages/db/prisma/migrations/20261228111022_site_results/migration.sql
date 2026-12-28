-- CreateEnum
CREATE TYPE "CheckState" AS ENUM ('must_fix', 'recommended', 'information', 'passed', 'could_not_test');

-- CreateEnum
CREATE TYPE "Confidence" AS ENUM ('confirmed', 'likely', 'needs_checking');

-- AlterTable
ALTER TABLE "SiteScan" ADD COLUMN     "followRobots" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "pagesChecked" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pagesSkipped" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "skipped" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "tools" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "SiteCheck" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "check" TEXT NOT NULL,
    "state" "CheckState" NOT NULL,
    "tool" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "SiteCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteFinding" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "check" TEXT NOT NULL,
    "state" "CheckState" NOT NULL,
    "severity" "Severity",
    "confidence" "Confidence" NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "tools" TEXT[],
    "fingerprint" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "SiteFinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SiteCheck_scanId_check_key" ON "SiteCheck"("scanId", "check");

-- CreateIndex
CREATE UNIQUE INDEX "SiteFinding_scanId_fingerprint_key" ON "SiteFinding"("scanId", "fingerprint");

-- AddForeignKey
ALTER TABLE "SiteCheck" ADD CONSTRAINT "SiteCheck_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SiteScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteFinding" ADD CONSTRAINT "SiteFinding_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SiteScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
