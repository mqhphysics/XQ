ALTER TABLE "identity_applications"
  ADD COLUMN IF NOT EXISTS "custom_title" VARCHAR(80);

ALTER TABLE "identity_applications"
  DROP CONSTRAINT IF EXISTS "identity_applications_kind_check";

ALTER TABLE "identity_applications"
  ADD CONSTRAINT "identity_applications_kind_check"
    CHECK ("kind" IN (
      'STUDENT',
      'PLAYER',
      'TEAM_CAPTAIN',
      'TEAM_COACH',
      'MATCH_REPORTER',
      'TOURNAMENT_ADMIN',
      'OTHER',
      'STUDENT_REGISTRATION'
    ));

ALTER TABLE "identity_records"
  DROP CONSTRAINT IF EXISTS "identity_records_kind_check",
  DROP CONSTRAINT IF EXISTS "identity_records_check";

ALTER TABLE "identity_records"
  ADD CONSTRAINT "identity_records_kind_check"
    CHECK ("kind" IN (
      'STUDENT',
      'PLAYER',
      'TEAM_CAPTAIN',
      'TEAM_COACH',
      'MATCH_REPORTER',
      'TOURNAMENT_ADMIN',
      'OTHER'
    )),
  ADD CONSTRAINT "identity_records_check"
    CHECK (
      ("kind" IN ('TEAM_CAPTAIN', 'TEAM_COACH')
        AND "team_id" IS NOT NULL
        AND "scope_type" = 'TEAM'
        AND "scope_id" = "team_id"::text
        AND "player_profile_id" IS NULL)
      OR ("kind" = 'MATCH_REPORTER'
        AND "scope_type" IN ('MATCH', 'TOURNAMENT')
        AND "team_id" IS NULL
        AND "player_profile_id" IS NULL)
      OR ("kind" = 'TOURNAMENT_ADMIN'
        AND "scope_type" = 'TOURNAMENT'
        AND "team_id" IS NULL
        AND "player_profile_id" IS NULL)
      OR ("kind" = 'PLAYER'
        AND "player_profile_id" IS NOT NULL
        AND "scope_type" = 'ORGANIZATION'
        AND "scope_id" = "organization_id"::text
        AND "team_id" IS NULL)
      OR ("kind" = 'STUDENT'
        AND "player_profile_id" IS NULL
        AND "scope_type" = 'ORGANIZATION'
        AND "scope_id" = "organization_id"::text
        AND "team_id" IS NULL)
      OR ("kind" = 'OTHER'
        AND "player_profile_id" IS NULL
        AND (
          ("scope_type" = 'ORGANIZATION' AND "scope_id" = "organization_id"::text AND "team_id" IS NULL)
          OR ("scope_type" = 'TEAM' AND "team_id" IS NOT NULL AND "scope_id" = "team_id"::text)
        ))
    );

ALTER TABLE "direct_messages"
  DROP CONSTRAINT IF EXISTS "direct_messages_kind_check";

ALTER TABLE "direct_messages"
  ADD CONSTRAINT "direct_messages_kind_check"
    CHECK ("kind" IN ('USER', 'ADMIN_NOTICE', 'ROLE_HANDOVER'));
