-- CreateEnum
CREATE TYPE "FindingKind" AS ENUM ('code', 'secret', 'package');

-- AlterTable
ALTER TABLE "Finding" ADD COLUMN "kind" "FindingKind" NOT NULL DEFAULT 'code';

-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[];
