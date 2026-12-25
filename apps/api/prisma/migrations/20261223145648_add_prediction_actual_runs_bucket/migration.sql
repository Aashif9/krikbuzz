-- AlterTable
ALTER TABLE "prediction_scores" ADD COLUMN     "actual_bucket" TEXT,
ADD COLUMN     "actual_runs" INTEGER;
