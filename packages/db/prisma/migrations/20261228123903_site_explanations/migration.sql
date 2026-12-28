-- AlterTable
ALTER TABLE "Site" ADD COLUMN     "aiConsentAt" TIMESTAMP(3),
ADD COLUMN     "aiConsentTo" TEXT,
ADD COLUMN     "keepDays" INTEGER NOT NULL DEFAULT 90;

-- AlterTable
ALTER TABLE "SiteFinding" ADD COLUMN     "dismissReason" TEXT,
ADD COLUMN     "status" "FindingStatus" NOT NULL DEFAULT 'open';

-- AlterTable
ALTER TABLE "SiteScan" ADD COLUMN     "evidenceDeletedAt" TIMESTAMP(3),
ADD COLUMN     "progress" TEXT;

-- CreateTable
CREATE TABLE "SiteExplanation" (
    "id" UUID NOT NULL,
    "findingId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "model" TEXT,
    "promptVersion" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "impact" TEXT,
    "steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "uncertainty" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "SiteExplanation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SiteExplanation_findingId_createdAt_idx" ON "SiteExplanation"("findingId", "createdAt");

-- AddForeignKey
ALTER TABLE "SiteExplanation" ADD CONSTRAINT "SiteExplanation_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "SiteFinding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One request at a time for each finding.
CREATE UNIQUE INDEX "SiteExplanation_one_active_per_finding" ON "SiteExplanation" ("findingId") WHERE "status" IN ('queued', 'running');
