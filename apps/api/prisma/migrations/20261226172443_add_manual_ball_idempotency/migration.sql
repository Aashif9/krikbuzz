-- CreateTable
CREATE TABLE "manual_ball_idempotency" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "admin_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "request_payload" JSONB NOT NULL,
    "response_payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "manual_ball_idempotency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "manual_ball_idempotency_created_at_idx" ON "manual_ball_idempotency"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "manual_ball_idempotency_match_id_admin_id_idempotency_key_key" ON "manual_ball_idempotency"("match_id", "admin_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "manual_ball_idempotency" ADD CONSTRAINT "manual_ball_idempotency_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
