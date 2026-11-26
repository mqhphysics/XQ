ALTER TABLE "matches"
  ADD COLUMN IF NOT EXISTS "penalty_shootout" JSONB;

ALTER TABLE "match_official_sheets"
  ADD COLUMN IF NOT EXISTS "ai_result" JSONB;
