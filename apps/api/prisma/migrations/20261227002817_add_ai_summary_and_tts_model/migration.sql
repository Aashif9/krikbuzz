-- AlterTable
ALTER TABLE "ai_settings" ADD COLUMN     "summary_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "tts_model" TEXT NOT NULL DEFAULT 'neural2';
