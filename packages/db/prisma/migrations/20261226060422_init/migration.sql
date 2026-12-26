-- CreateEnum
CREATE TYPE "ProjectKind" AS ENUM ('github', 'sample');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('queued', 'running', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('critical', 'high', 'medium', 'low');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('open', 'dismissed');

-- CreateEnum
CREATE TYPE "FixStatus" AS ENUM ('proposed', 'approved', 'verifying', 'verified', 'failed', 'inconclusive', 'rejected', 'replaced', 'pr_opened');

-- CreateEnum
CREATE TYPE "DecisionAction" AS ENUM ('approve', 'reject', 'request_changes');

-- CreateEnum
CREATE TYPE "VerificationResult" AS ENUM ('verified', 'failed', 'inconclusive');

-- CreateTable
CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "kind" "ProjectKind" NOT NULL,
    "name" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "repositoryUrl" TEXT,
    "defaultBranch" TEXT,
    "aiConsentAt" TIMESTAMP(3),
    "aiConsentTo" TEXT,
    "deletingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Scan" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "commit" TEXT,
    "scannerVersion" TEXT,
    "rulesVersion" TEXT,
    "filesScanned" INTEGER,
    "unparsedFiles" TEXT[],
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Scan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Finding" (
    "id" UUID NOT NULL,
    "scanId" UUID NOT NULL,
    "rule" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "severity" "Severity" NOT NULL,
    "message" TEXT NOT NULL,
    "file" TEXT NOT NULL,
    "startLine" INTEGER NOT NULL,
    "endLine" INTEGER NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "matchHash" TEXT NOT NULL,
    "snippet" TEXT NOT NULL,
    "snippetStart" INTEGER NOT NULL,
    "status" "FindingStatus" NOT NULL DEFAULT 'open',
    "dismissReason" TEXT,

    CONSTRAINT "Finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixRequest" (
    "id" UUID NOT NULL,
    "findingId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "feedback" TEXT,
    "previousFixId" UUID,
    "message" TEXT,
    "model" TEXT,
    "promptVersion" TEXT,
    "attempts" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "FixRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Explanation" (
    "id" UUID NOT NULL,
    "findingId" UUID NOT NULL,
    "fixRequestId" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "uncertainty" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Explanation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fix" (
    "id" UUID NOT NULL,
    "findingId" UUID NOT NULL,
    "fixRequestId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "baseCommit" TEXT NOT NULL,
    "edits" JSONB NOT NULL,
    "diff" TEXT NOT NULL,
    "diffHash" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "FixStatus" NOT NULL DEFAULT 'proposed',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Fix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decision" (
    "id" UUID NOT NULL,
    "fixId" UUID NOT NULL,
    "action" "DecisionAction" NOT NULL,
    "comment" TEXT,
    "diffHash" TEXT NOT NULL,
    "baseCommit" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" UUID NOT NULL,
    "fixId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "result" "VerificationResult",
    "reason" TEXT,
    "noTests" BOOLEAN NOT NULL DEFAULT false,
    "notRun" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckResult" (
    "id" UUID NOT NULL,
    "verificationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "log" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PullRequest" (
    "id" UUID NOT NULL,
    "fixId" UUID NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "branch" TEXT NOT NULL,
    "url" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PullRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "detail" TEXT,
    "relatedType" TEXT,
    "relatedId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Project_sourceKey_key" ON "Project"("sourceKey");

-- CreateIndex
CREATE INDEX "Scan_projectId_createdAt_idx" ON "Scan"("projectId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Finding_scanId_fingerprint_key" ON "Finding"("scanId", "fingerprint");

-- CreateIndex
CREATE INDEX "FixRequest_findingId_createdAt_idx" ON "FixRequest"("findingId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Explanation_fixRequestId_key" ON "Explanation"("fixRequestId");

-- CreateIndex
CREATE INDEX "Explanation_findingId_idx" ON "Explanation"("findingId");

-- CreateIndex
CREATE UNIQUE INDEX "Fix_fixRequestId_key" ON "Fix"("fixRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "Fix_findingId_revision_key" ON "Fix"("findingId", "revision");

-- CreateIndex
CREATE INDEX "Decision_fixId_idx" ON "Decision"("fixId");

-- CreateIndex
CREATE INDEX "Verification_fixId_createdAt_idx" ON "Verification"("fixId", "createdAt");

-- CreateIndex
CREATE INDEX "CheckResult_verificationId_idx" ON "CheckResult"("verificationId");

-- CreateIndex
CREATE UNIQUE INDEX "PullRequest_fixId_key" ON "PullRequest"("fixId");

-- CreateIndex
CREATE INDEX "AuditEvent_projectId_createdAt_idx" ON "AuditEvent"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "Scan" ADD CONSTRAINT "Scan_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixRequest" ADD CONSTRAINT "FixRequest_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Explanation" ADD CONSTRAINT "Explanation_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Explanation" ADD CONSTRAINT "Explanation_fixRequestId_fkey" FOREIGN KEY ("fixRequestId") REFERENCES "FixRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fix" ADD CONSTRAINT "Fix_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fix" ADD CONSTRAINT "Fix_fixRequestId_fkey" FOREIGN KEY ("fixRequestId") REFERENCES "FixRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_fixId_fkey" FOREIGN KEY ("fixId") REFERENCES "Fix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Verification" ADD CONSTRAINT "Verification_fixId_fkey" FOREIGN KEY ("fixId") REFERENCES "Fix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckResult" ADD CONSTRAINT "CheckResult_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "Verification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PullRequest" ADD CONSTRAINT "PullRequest_fixId_fkey" FOREIGN KEY ("fixId") REFERENCES "Fix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one active job of each kind. This also stops double clicks and parallel requests.
CREATE UNIQUE INDEX "Scan_one_active_per_project" ON "Scan" ("projectId") WHERE "status" IN ('queued', 'running');
CREATE UNIQUE INDEX "FixRequest_one_active_per_finding" ON "FixRequest" ("findingId") WHERE "status" IN ('queued', 'running');
CREATE UNIQUE INDEX "Verification_one_active_per_fix" ON "Verification" ("fixId") WHERE "status" IN ('queued', 'running');
