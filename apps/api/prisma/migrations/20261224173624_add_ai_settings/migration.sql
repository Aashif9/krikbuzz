-- CreateTable
CREATE TABLE "ai_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "master_enabled" BOOLEAN NOT NULL DEFAULT true,
    "commentary_enabled" BOOLEAN NOT NULL DEFAULT true,
    "commentary_provider" TEXT NOT NULL DEFAULT 'GEMINI',
    "commentary_model" TEXT NOT NULL DEFAULT 'gemini-3.5-flash-lite',
    "ask_match_enabled" BOOLEAN NOT NULL DEFAULT true,
    "ask_match_provider" TEXT NOT NULL DEFAULT 'GEMINI',
    "ask_match_model" TEXT NOT NULL DEFAULT 'gemini-3.5-flash-lite',
    "chat_moderation_enabled" BOOLEAN NOT NULL DEFAULT true,
    "allow_unmoderated_chat" BOOLEAN NOT NULL DEFAULT false,
    "moderation_provider" TEXT NOT NULL DEFAULT 'GEMINI',
    "moderation_model" TEXT NOT NULL DEFAULT 'gemini-3.5-flash-lite',
    "voice_enabled" BOOLEAN NOT NULL DEFAULT false,
    "tts_provider" TEXT NOT NULL DEFAULT 'GOOGLE_TTS',
    "tts_voice" TEXT NOT NULL DEFAULT 'en-IN-Neural2-B',
    "tts_language" TEXT NOT NULL DEFAULT 'en-IN',
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by" TEXT,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_config_audit_logs" (
    "id" TEXT NOT NULL,
    "admin_id" TEXT,
    "action" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_config_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_config_audit_logs_created_at_idx" ON "ai_config_audit_logs"("created_at");
