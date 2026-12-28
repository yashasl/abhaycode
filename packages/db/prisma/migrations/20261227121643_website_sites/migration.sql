-- CreateEnum
CREATE TYPE "SiteEnvironment" AS ENUM ('production', 'staging');

-- CreateEnum
CREATE TYPE "ProofMethod" AS ENUM ('dns', 'file');

-- CreateEnum
CREATE TYPE "ProofStatus" AS ENUM ('waiting', 'verified', 'lost', 'expired');

-- CreateTable
CREATE TABLE "Site" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "scheme" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "environment" "SiteEnvironment" NOT NULL DEFAULT 'production',
    "deletingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Site_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteProof" (
    "id" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "method" "ProofMethod" NOT NULL,
    "token" TEXT NOT NULL,
    "status" "ProofStatus" NOT NULL DEFAULT 'waiting',
    "detail" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteProof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteConsent" (
    "id" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "person" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "textVersion" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteConsent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Site_projectId_idx" ON "Site"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Site_projectId_scheme_host_port_key" ON "Site"("projectId", "scheme", "host", "port");

-- CreateIndex
CREATE INDEX "SiteProof_siteId_createdAt_idx" ON "SiteProof"("siteId", "createdAt");

-- CreateIndex
CREATE INDEX "SiteConsent_siteId_createdAt_idx" ON "SiteConsent"("siteId", "createdAt");

-- AddForeignKey
ALTER TABLE "Site" ADD CONSTRAINT "Site_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteProof" ADD CONSTRAINT "SiteProof_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteConsent" ADD CONSTRAINT "SiteConsent_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE CASCADE ON UPDATE CASCADE;
