-- CreateEnum
CREATE TYPE "mfa_factor_type" AS ENUM ('TOTP');

-- CreateEnum
CREATE TYPE "mfa_factor_status" AS ENUM ('PENDING', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "mfa_challenge_purpose" AS ENUM ('SIGN_IN', 'ENROLLMENT', 'STEP_UP');

-- CreateEnum
CREATE TYPE "mfa_source" AS ENUM ('IDENTITYHUB', 'IDENTITY_PROVIDER');

-- CreateEnum
CREATE TYPE "member_mfa_requirement" AS ENUM ('OPTIONAL', 'ADMINISTRATORS', 'EVERYONE');

-- CreateEnum
CREATE TYPE "end_user_mfa_requirement" AS ENUM ('OPTIONAL', 'REQUIRED');

-- AlterEnum
ALTER TYPE "session_revocation_reason" ADD VALUE 'MFA_CHANGED';
ALTER TYPE "session_revocation_reason" ADD VALUE 'MFA_REQUIRED';

-- AlterTable
ALTER TABLE "end_user_sessions" ADD COLUMN     "mfa_source" "mfa_source",
ADD COLUMN     "mfa_verified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "oauth_authorization_codes" ADD COLUMN     "mfa_source" "mfa_source",
ADD COLUMN     "mfa_verified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "authenticated_at" TIMESTAMPTZ(3),
ADD COLUMN     "authentication_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mfa_verified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "sso_connections" ADD COLUMN     "trusted_mfa_contexts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "trusted_mfa_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "user_mfa_factors" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "mfa_factor_type" NOT NULL DEFAULT 'TOTP',
    "status" "mfa_factor_status" NOT NULL DEFAULT 'PENDING',
    "secret_encrypted" TEXT,
    "last_used_step" BIGINT,
    "last_used_at" TIMESTAMPTZ(3),
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "disabled_at" TIMESTAMPTZ(3),

    CONSTRAINT "user_mfa_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_mfa_challenges" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "purpose" "mfa_challenge_purpose" NOT NULL,
    "session_id" UUID,
    "authenticated_at" TIMESTAMPTZ(3),
    "authentication_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),

    CONSTRAINT "user_mfa_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_mfa_factors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "type" "mfa_factor_type" NOT NULL DEFAULT 'TOTP',
    "status" "mfa_factor_status" NOT NULL DEFAULT 'PENDING',
    "secret_encrypted" TEXT,
    "last_used_step" BIGINT,
    "last_used_at" TIMESTAMPTZ(3),
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "disabled_at" TIMESTAMPTZ(3),

    CONSTRAINT "end_user_mfa_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_recovery_codes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "end_user_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_mfa_challenges" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "session_type" "end_user_session_type" NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "purpose" "mfa_challenge_purpose" NOT NULL,
    "session_id" UUID,
    "authenticated_at" TIMESTAMPTZ(3),
    "authentication_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sso_connection_id" UUID,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),

    CONSTRAINT "end_user_mfa_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_mfa_policies" (
    "organization_id" UUID NOT NULL,
    "member_requirement" "member_mfa_requirement" NOT NULL DEFAULT 'OPTIONAL',
    "member_grace_ends_at" TIMESTAMPTZ(3),
    "end_user_requirement" "end_user_mfa_requirement" NOT NULL DEFAULT 'OPTIONAL',
    "end_user_grace_ends_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_mfa_policies_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "application_mfa_policies" (
    "application_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_requirement" "end_user_mfa_requirement" NOT NULL DEFAULT 'OPTIONAL',
    "end_user_grace_ends_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "application_mfa_policies_pkey" PRIMARY KEY ("application_id")
);

-- CreateIndex
CREATE INDEX "user_mfa_factors_user_id_idx" ON "user_mfa_factors"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_recovery_codes_user_id_code_hash_key" ON "user_recovery_codes"("user_id", "code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "user_mfa_challenges_token_hash_key" ON "user_mfa_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "user_mfa_challenges_user_id_idx" ON "user_mfa_challenges"("user_id");

-- CreateIndex
CREATE INDEX "user_mfa_challenges_session_id_idx" ON "user_mfa_challenges"("session_id");

-- CreateIndex
CREATE INDEX "end_user_mfa_factors_organization_id_end_user_id_idx" ON "end_user_mfa_factors"("organization_id", "end_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_recovery_codes_organization_id_end_user_id_code_ha_key" ON "end_user_recovery_codes"("organization_id", "end_user_id", "code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_mfa_challenges_token_hash_key" ON "end_user_mfa_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "end_user_mfa_challenges_organization_id_end_user_id_idx" ON "end_user_mfa_challenges"("organization_id", "end_user_id");

-- CreateIndex
CREATE INDEX "end_user_mfa_challenges_organization_id_application_id_idx" ON "end_user_mfa_challenges"("organization_id", "application_id");

-- CreateIndex
CREATE INDEX "end_user_mfa_challenges_organization_id_session_id_idx" ON "end_user_mfa_challenges"("organization_id", "session_id");

-- CreateIndex
CREATE INDEX "end_user_mfa_challenges_organization_id_sso_connection_id_idx" ON "end_user_mfa_challenges"("organization_id", "sso_connection_id");

-- CreateIndex
CREATE UNIQUE INDEX "application_mfa_policies_organization_id_application_id_key" ON "application_mfa_policies"("organization_id", "application_id");

-- AddForeignKey
ALTER TABLE "user_mfa_factors" ADD CONSTRAINT "user_mfa_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_recovery_codes" ADD CONSTRAINT "user_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_mfa_challenges" ADD CONSTRAINT "user_mfa_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "user_mfa_challenges" ADD CONSTRAINT "user_mfa_challenges_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_mfa_factors" ADD CONSTRAINT "end_user_mfa_factors_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_recovery_codes" ADD CONSTRAINT "end_user_recovery_codes_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_mfa_challenges" ADD CONSTRAINT "end_user_mfa_challenges_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_mfa_challenges" ADD CONSTRAINT "end_user_mfa_challenges_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_mfa_challenges" ADD CONSTRAINT "end_user_mfa_challenges_organization_id_session_id_fkey" FOREIGN KEY ("organization_id", "session_id") REFERENCES "end_user_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_mfa_challenges" ADD CONSTRAINT "end_user_mfa_challenges_organization_id_sso_connection_id_fkey" FOREIGN KEY ("organization_id", "sso_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "organization_mfa_policies" ADD CONSTRAINT "organization_mfa_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "application_mfa_policies" ADD CONSTRAINT "application_mfa_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "application_mfa_policies" ADD CONSTRAINT "application_mfa_policies_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Rules that Prisma cannot express.

-- Signing in as an administrator was only possible with a password so far, and
-- these sessions start right after it was checked.
UPDATE "sessions"
SET "authenticated_at" = "created_at", "authentication_methods" = ARRAY['pwd'];

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_authentication_check"
    CHECK (("authenticated_at" IS NULL) = ("authentication_methods" = '{}')),
  ADD CONSTRAINT "sessions_mfa_check"
    CHECK ("mfa_verified_at" IS NULL OR "authenticated_at" IS NOT NULL);

ALTER TABLE "end_user_sessions"
  ADD CONSTRAINT "end_user_sessions_mfa_check"
    CHECK (("mfa_verified_at" IS NULL) = ("mfa_source" IS NULL)
      AND ("mfa_source" IS DISTINCT FROM 'IDENTITY_PROVIDER' OR "sso_connection_id" IS NOT NULL));

ALTER TABLE "oauth_authorization_codes"
  ADD CONSTRAINT "oauth_authorization_codes_mfa_check"
    CHECK (("mfa_verified_at" IS NULL) = ("mfa_source" IS NULL)
      AND ("mfa_source" IS DISTINCT FROM 'IDENTITY_PROVIDER' OR "sso_connection_id" IS NOT NULL));

-- One factor in use, and one being set up, for each account.
CREATE UNIQUE INDEX "user_mfa_factors_active_idx"
  ON "user_mfa_factors" ("user_id", "type") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "user_mfa_factors_pending_idx"
  ON "user_mfa_factors" ("user_id", "type") WHERE "status" = 'PENDING';

ALTER TABLE "user_mfa_factors"
  -- A disabled factor keeps its record for the audit log, but not its secret.
  ADD CONSTRAINT "user_mfa_factors_status_check"
    CHECK (CASE "status"
      WHEN 'PENDING' THEN "secret_encrypted" IS NOT NULL AND "verified_at" IS NULL AND "disabled_at" IS NULL
      WHEN 'ACTIVE' THEN "secret_encrypted" IS NOT NULL AND "verified_at" IS NOT NULL
        AND "last_used_step" IS NOT NULL AND "disabled_at" IS NULL
      ELSE "secret_encrypted" IS NULL AND "disabled_at" IS NOT NULL
    END),
  -- Encrypted by secret-box.js: version, key, nonce, tag and text.
  ADD CONSTRAINT "user_mfa_factors_secret_check"
    CHECK ("secret_encrypted" ~ '^v1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'),
  ADD CONSTRAINT "user_mfa_factors_failed_attempts_check" CHECK ("failed_attempts" >= 0);

ALTER TABLE "user_recovery_codes"
  ADD CONSTRAINT "user_recovery_codes_code_hash_check" CHECK ("code_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "user_mfa_challenges"
  ADD CONSTRAINT "user_mfa_challenges_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "user_mfa_challenges_expiry_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "user_mfa_challenges_failed_attempts_check" CHECK ("failed_attempts" >= 0),
  -- Either a session exists and is raised, or the first factor waits for one.
  ADD CONSTRAINT "user_mfa_challenges_purpose_check"
    CHECK (("purpose" = 'STEP_UP') = ("session_id" IS NOT NULL)
      AND ("purpose" <> 'STEP_UP' OR ("authenticated_at" IS NULL AND "authentication_methods" = '{}'))
      AND ("purpose" = 'STEP_UP' OR "authenticated_at" IS NOT NULL));

-- One factor in use, and one being set up, for each account.
CREATE UNIQUE INDEX "end_user_mfa_factors_active_idx"
  ON "end_user_mfa_factors" ("organization_id", "end_user_id", "type") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "end_user_mfa_factors_pending_idx"
  ON "end_user_mfa_factors" ("organization_id", "end_user_id", "type") WHERE "status" = 'PENDING';

ALTER TABLE "end_user_mfa_factors"
  -- A disabled factor keeps its record for the audit log, but not its secret.
  ADD CONSTRAINT "end_user_mfa_factors_status_check"
    CHECK (CASE "status"
      WHEN 'PENDING' THEN "secret_encrypted" IS NOT NULL AND "verified_at" IS NULL AND "disabled_at" IS NULL
      WHEN 'ACTIVE' THEN "secret_encrypted" IS NOT NULL AND "verified_at" IS NOT NULL
        AND "last_used_step" IS NOT NULL AND "disabled_at" IS NULL
      ELSE "secret_encrypted" IS NULL AND "disabled_at" IS NOT NULL
    END),
  -- Encrypted by secret-box.js: version, key, nonce, tag and text.
  ADD CONSTRAINT "end_user_mfa_factors_secret_check"
    CHECK ("secret_encrypted" ~ '^v1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'),
  ADD CONSTRAINT "end_user_mfa_factors_failed_attempts_check" CHECK ("failed_attempts" >= 0);

ALTER TABLE "end_user_recovery_codes"
  ADD CONSTRAINT "end_user_recovery_codes_code_hash_check" CHECK ("code_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "end_user_mfa_challenges"
  ADD CONSTRAINT "end_user_mfa_challenges_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "end_user_mfa_challenges_expiry_check" CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "end_user_mfa_challenges_failed_attempts_check" CHECK ("failed_attempts" >= 0),
  -- Either a session exists and is raised, or the first factor waits for one.
  ADD CONSTRAINT "end_user_mfa_challenges_purpose_check"
    CHECK (("purpose" = 'STEP_UP') = ("session_id" IS NOT NULL)
      AND ("purpose" <> 'STEP_UP' OR ("authenticated_at" IS NULL AND "authentication_methods" = '{}'))
      AND ("purpose" = 'STEP_UP' OR "authenticated_at" IS NOT NULL OR "sso_connection_id" IS NOT NULL));

ALTER TABLE "organization_mfa_policies"
  ADD CONSTRAINT "organization_mfa_policies_grace_check"
    CHECK (("member_grace_ends_at" IS NULL OR "member_requirement" <> 'OPTIONAL')
      AND ("end_user_grace_ends_at" IS NULL OR "end_user_requirement" <> 'OPTIONAL'));

ALTER TABLE "application_mfa_policies"
  ADD CONSTRAINT "application_mfa_policies_grace_check"
    CHECK ("end_user_grace_ends_at" IS NULL OR "end_user_requirement" <> 'OPTIONAL');
