-- CreateEnum
CREATE TYPE "InningsStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MatchResultType" AS ENUM ('WIN', 'TIE', 'NO_RESULT');

-- AlterTable
ALTER TABLE "innings" ADD COLUMN     "status" "InningsStatus" NOT NULL DEFAULT 'IN_PROGRESS';

-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "result_text" TEXT,
ADD COLUMN     "result_type" "MatchResultType",
ADD COLUMN     "winner_team" TEXT;

-- CreateTable
CREATE TABLE "match_audit_logs" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "admin_id" TEXT,
    "action" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "match_audit_logs_match_id_created_at_idx" ON "match_audit_logs"("match_id", "created_at");

-- AddForeignKey
ALTER TABLE "match_audit_logs" ADD CONSTRAINT "match_audit_logs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
