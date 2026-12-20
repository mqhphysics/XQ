-- CreateTable: match_officials (indexed projection for signed & scheduled match officials)
CREATE TABLE IF NOT EXISTS "match_officials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "match_id" UUID NOT NULL,
    "role" VARCHAR(32) NOT NULL,
    "assignment" VARCHAR(16) NOT NULL DEFAULT 'SIGNED',
    "student_record_id" UUID,
    "display_name" VARCHAR(120) NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_officials_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "match_officials_role_check" CHECK ("role" IN ('REFEREE', 'ASSISTANT_REFEREE_1', 'ASSISTANT_REFEREE_2', 'FOURTH_OFFICIAL')),
    CONSTRAINT "match_officials_assignment_check" CHECK ("assignment" IN ('SIGNED', 'SCHEDULED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "match_officials_match_role_assignment_key"
    ON "match_officials"("match_id", "role", "assignment");
CREATE INDEX IF NOT EXISTS "match_officials_org_match_idx"
    ON "match_officials"("organization_id", "match_id");
CREATE INDEX IF NOT EXISTS "match_officials_org_student_assignment_idx"
    ON "match_officials"("organization_id", "student_record_id", "assignment");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'match_officials_organization_id_fkey') THEN
        ALTER TABLE "match_officials"
            ADD CONSTRAINT "match_officials_organization_id_fkey"
            FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'match_officials_match_organization_fkey') THEN
        ALTER TABLE "match_officials"
            ADD CONSTRAINT "match_officials_match_organization_fkey"
            FOREIGN KEY ("match_id", "organization_id") REFERENCES "matches"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'match_officials_student_record_id_fkey') THEN
        ALTER TABLE "match_officials"
            ADD CONSTRAINT "match_officials_student_record_id_fkey"
            FOREIGN KEY ("student_record_id") REFERENCES "student_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- Backfill latest SIGNED officials from historical audit_logs
WITH latest_recorded AS (
    SELECT DISTINCT ON (organization_id, target_id)
        organization_id,
        target_id::uuid AS match_id,
        actor_user_id,
        created_at,
        after_summary
    FROM audit_logs
    WHERE action = 'MATCH_OFFICIALS_RECORDED'
      AND target_type = 'Match'
      AND target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    ORDER BY organization_id, target_id, created_at DESC, id DESC
),
parsed_recorded AS (
    SELECT
        lr.organization_id,
        lr.match_id,
        lr.actor_user_id,
        lr.created_at,
        elem->>'role' AS role,
        CASE
            WHEN elem->>'studentRecordId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            THEN (elem->>'studentRecordId')::uuid
            ELSE NULL
        END AS raw_student_id,
        NULLIF(BTRIM(COALESCE(elem->>'displayName', '')), '') AS raw_display_name
    FROM latest_recorded lr
    JOIN matches m ON m.id = lr.match_id AND m.organization_id = lr.organization_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(lr.after_summary->'officials', '[]'::jsonb)) elem
    WHERE lr.after_summary->>'matchId' = lr.match_id::text
      AND elem->>'role' IN ('REFEREE', 'ASSISTANT_REFEREE_1', 'ASSISTANT_REFEREE_2', 'FOURTH_OFFICIAL')
)
INSERT INTO "match_officials" (
    "organization_id", "match_id", "role", "assignment", "student_record_id", "display_name", "updated_by_user_id", "created_at", "updated_at"
)
SELECT
    pr.organization_id,
    pr.match_id,
    pr.role,
    'SIGNED',
    sr.id,
    COALESCE(sr.real_name, pr.raw_display_name),
    pr.actor_user_id,
    pr.created_at,
    pr.created_at
FROM parsed_recorded pr
LEFT JOIN student_records sr
    ON sr.id = pr.raw_student_id
   AND sr.organization_id = pr.organization_id
   AND sr.status = 'ACTIVE'
WHERE COALESCE(sr.real_name, pr.raw_display_name) IS NOT NULL
  AND (pr.raw_student_id IS NULL OR sr.id IS NOT NULL)
ON CONFLICT ("match_id", "role", "assignment") DO NOTHING;

-- Backfill latest SCHEDULED officials from historical audit_logs
WITH latest_scheduled AS (
    SELECT DISTINCT ON (organization_id, target_id)
        organization_id,
        target_id::uuid AS match_id,
        actor_user_id,
        created_at,
        after_summary
    FROM audit_logs
    WHERE action = 'MATCH_OFFICIALS_SCHEDULED'
      AND target_type = 'Match'
      AND target_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    ORDER BY organization_id, target_id, created_at DESC, id DESC
),
parsed_scheduled AS (
    SELECT
        ls.organization_id,
        ls.match_id,
        ls.actor_user_id,
        ls.created_at,
        elem->>'role' AS role,
        CASE
            WHEN elem->>'studentRecordId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            THEN (elem->>'studentRecordId')::uuid
            ELSE NULL
        END AS raw_student_id,
        NULLIF(BTRIM(COALESCE(elem->>'displayName', '')), '') AS raw_display_name
    FROM latest_scheduled ls
    JOIN matches m ON m.id = ls.match_id AND m.organization_id = ls.organization_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(ls.after_summary->'officials', '[]'::jsonb)) elem
    WHERE ls.after_summary->>'matchId' = ls.match_id::text
      AND elem->>'role' IN ('REFEREE', 'ASSISTANT_REFEREE_1', 'ASSISTANT_REFEREE_2', 'FOURTH_OFFICIAL')
)
INSERT INTO "match_officials" (
    "organization_id", "match_id", "role", "assignment", "student_record_id", "display_name", "updated_by_user_id", "created_at", "updated_at"
)
SELECT
    ps.organization_id,
    ps.match_id,
    ps.role,
    'SCHEDULED',
    sr.id,
    COALESCE(sr.real_name, ps.raw_display_name),
    ps.actor_user_id,
    ps.created_at,
    ps.created_at
FROM parsed_scheduled ps
LEFT JOIN student_records sr
    ON sr.id = ps.raw_student_id
   AND sr.organization_id = ps.organization_id
   AND sr.status = 'ACTIVE'
WHERE COALESCE(sr.real_name, ps.raw_display_name) IS NOT NULL
ON CONFLICT ("match_id", "role", "assignment") DO NOTHING;

-- CreateTable: official_sheet_ai_jobs (persistent AI recognition job queue & rate-limit audit)
CREATE TABLE IF NOT EXISTS "official_sheet_ai_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "match_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "dedupe_key" VARCHAR(256) NOT NULL,
    "sheet_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "deferred" BOOLEAN NOT NULL DEFAULT false,
    "deferred_user_id" UUID,
    "notification_sent" BOOLEAN NOT NULL DEFAULT false,
    "error" VARCHAR(500),
    "result" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "official_sheet_ai_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "official_sheet_ai_jobs_org_match_status_idx"
    ON "official_sheet_ai_jobs"("organization_id", "match_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "official_sheet_ai_jobs_org_user_created_idx"
    ON "official_sheet_ai_jobs"("organization_id", "user_id", "created_at");
CREATE INDEX IF NOT EXISTS "official_sheet_ai_jobs_org_dedupe_status_idx"
    ON "official_sheet_ai_jobs"("organization_id", "dedupe_key", "status");

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'official_sheet_ai_jobs_organization_id_fkey') THEN
        ALTER TABLE "official_sheet_ai_jobs"
            ADD CONSTRAINT "official_sheet_ai_jobs_organization_id_fkey"
            FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'official_sheet_ai_jobs_match_organization_fkey') THEN
        ALTER TABLE "official_sheet_ai_jobs"
            ADD CONSTRAINT "official_sheet_ai_jobs_match_organization_fkey"
            FOREIGN KEY ("match_id", "organization_id") REFERENCES "matches"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
