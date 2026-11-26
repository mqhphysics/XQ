ALTER TABLE "matches"
  ADD COLUMN IF NOT EXISTS "live_phase" VARCHAR(24),
  ADD COLUMN IF NOT EXISTS "live_phase_changed_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "live_stream_url" VARCHAR(512),
  ADD COLUMN IF NOT EXISTS "live_stream_updated_at" TIMESTAMPTZ(3);
