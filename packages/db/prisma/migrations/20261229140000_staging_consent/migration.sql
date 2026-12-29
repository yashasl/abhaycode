-- AlterTable
ALTER TABLE "Site" ADD COLUMN     "stagingConfirmedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SiteConsent" ADD COLUMN     "scanId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "SiteConsent_scanId_level_key" ON "SiteConsent"("scanId", "level");

-- AddForeignKey
ALTER TABLE "SiteConsent" ADD CONSTRAINT "SiteConsent_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "SiteScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Consent for active tests belongs to exactly one scan.
ALTER TABLE "SiteConsent" ADD CONSTRAINT "SiteConsent_active_needs_scan" CHECK ("level" = 'safe' OR "scanId" IS NOT NULL);
