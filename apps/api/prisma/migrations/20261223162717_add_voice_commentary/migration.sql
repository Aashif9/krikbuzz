-- CreateTable
CREATE TABLE "voice_commentaries" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "innings" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "audio_key" TEXT NOT NULL,
    "audio_url" TEXT NOT NULL,
    "audio_format" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_commentaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voice_commentaries_match_id_seq_idx" ON "voice_commentaries"("match_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "voice_commentaries_match_id_innings_seq_key" ON "voice_commentaries"("match_id", "innings", "seq");

-- AddForeignKey
ALTER TABLE "voice_commentaries" ADD CONSTRAINT "voice_commentaries_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
