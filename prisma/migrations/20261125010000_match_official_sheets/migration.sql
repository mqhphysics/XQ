CREATE TABLE IF NOT EXISTS "match_official_sheets" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "tournament_id" UUID NOT NULL,
  "match_id" UUID NOT NULL,
  "uploaded_by_user_id" UUID NOT NULL,
  "file_name" VARCHAR(128) NOT NULL,
  "mime_type" VARCHAR(32) NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "page_label" VARCHAR(80),
  "ai_status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "ai_processed_at" TIMESTAMPTZ(3),
  "ai_note" VARCHAR(500),
  "deleted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "match_official_sheets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "match_official_sheets_ai_status_check" CHECK ("ai_status" IN ('PENDING', 'PROCESSED', 'ARCHIVED')),
  CONSTRAINT "match_official_sheets_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "match_official_sheets_tournament_organization_fkey"
    FOREIGN KEY ("tournament_id", "organization_id") REFERENCES "tournaments"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "match_official_sheets_match_organization_fkey"
    FOREIGN KEY ("match_id", "organization_id") REFERENCES "matches"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "match_official_sheets_uploaded_by_user_id_fkey"
    FOREIGN KEY ("uploaded_by_user_id") REFERENCES "app_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "match_official_sheets_org_match_deleted_created_idx"
  ON "match_official_sheets" ("organization_id", "match_id", "deleted_at", "created_at");

CREATE INDEX IF NOT EXISTS "match_official_sheets_org_ai_status_deleted_created_idx"
  ON "match_official_sheets" ("organization_id", "ai_status", "deleted_at", "created_at");
