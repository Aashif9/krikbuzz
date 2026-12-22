-- CreateEnum
CREATE TYPE "MatchFormat" AS ENUM ('T20', 'ODI', 'TEST');

-- CreateEnum
CREATE TYPE "TossDecision" AS ENUM ('BAT', 'BOWL');

-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "format" "MatchFormat" NOT NULL DEFAULT 'T20',
ADD COLUMN     "is_simulated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "overs_limit" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "scheduled_at" TIMESTAMP(3),
ADD COLUMN     "toss_decision" "TossDecision",
ADD COLUMN     "toss_winner" TEXT,
ADD COLUMN     "tournament_name" TEXT,
ADD COLUMN     "venue" TEXT;
