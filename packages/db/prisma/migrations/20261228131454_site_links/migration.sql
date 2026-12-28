-- CreateEnum
CREATE TYPE "LinkStrength" AS ENUM ('confirmed', 'likely', 'no_match');

-- AlterEnum
ALTER TYPE "FindingKind" ADD VALUE 'website';

-- AlterTable
ALTER TABLE "Finding" ADD COLUMN     "secretHash" TEXT,
ADD COLUMN     "siteCheck" TEXT,
ADD COLUMN     "siteFindingId" UUID,
ADD COLUMN     "siteFingerprint" TEXT;

-- AlterTable
ALTER TABLE "Scan" ADD COLUMN     "codeMap" JSONB;

-- AlterTable
ALTER TABLE "SiteFinding" ADD COLUMN     "goneAt" TIMESTAMP(3),
ADD COLUMN     "secretHash" TEXT;

-- AlterTable
ALTER TABLE "SiteScan" ADD COLUMN     "recheckOfId" UUID;

-- CreateTable
CREATE TABLE "FindingLink" (
    "id" UUID NOT NULL,
    "siteFindingId" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "strength" "LinkStrength" NOT NULL,
    "reason" TEXT NOT NULL,
    "file" TEXT,
    "startLine" INTEGER,
    "endLine" INTEGER,
    "snippet" TEXT NOT NULL DEFAULT '',
    "snippetStart" INTEGER,
    "findingId" UUID,
    "chosenBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FindingLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FindingLink_siteFindingId_key" ON "FindingLink"("siteFindingId");

-- CreateIndex
CREATE INDEX "FindingLink_scanId_idx" ON "FindingLink"("scanId");

-- AddForeignKey
ALTER TABLE "SiteScan" ADD CONSTRAINT "SiteScan_recheckOfId_fkey" FOREIGN KEY ("recheckOfId") REFERENCES "SiteFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingLink" ADD CONSTRAINT "FindingLink_siteFindingId_fkey" FOREIGN KEY ("siteFindingId") REFERENCES "SiteFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingLink" ADD CONSTRAINT "FindingLink_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingLink" ADD CONSTRAINT "FindingLink_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_siteFindingId_fkey" FOREIGN KEY ("siteFindingId") REFERENCES "SiteFinding"("id") ON DELETE SET NULL ON UPDATE CASCADE;
