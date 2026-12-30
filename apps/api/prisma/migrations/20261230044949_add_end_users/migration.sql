-- CreateEnum
CREATE TYPE "end_user_status" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "end_users" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "normalized_email" VARCHAR(320) NOT NULL,
    "email_verified_at" TIMESTAMPTZ(3),
    "username" VARCHAR(64),
    "name" VARCHAR(200),
    "given_name" VARCHAR(100),
    "family_name" VARCHAR(100),
    "phone_number" VARCHAR(16),
    "phone_number_verified_at" TIMESTAMPTZ(3),
    "status" "end_user_status" NOT NULL DEFAULT 'ACTIVE',
    "profile" JSONB NOT NULL DEFAULT '{}',
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "end_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_identities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "provider" VARCHAR(100) NOT NULL,
    "provider_subject" VARCHAR(255) NOT NULL,
    "email" VARCHAR(320),
    "normalized_email" VARCHAR(320),
    "email_verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "end_user_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "ip_address" INET,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "end_user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "end_user_refresh_tokens" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "rotated_from_id" UUID,
    "token_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "end_user_refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "end_users_organization_id_id_key" ON "end_users"("organization_id", "id");

-- CreateIndex
CREATE INDEX "end_user_identities_organization_id_end_user_id_id_idx" ON "end_user_identities"("organization_id", "end_user_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_identities_organization_id_provider_provider_subje_key" ON "end_user_identities"("organization_id", "provider", "provider_subject");

-- CreateIndex
CREATE INDEX "end_user_sessions_organization_id_end_user_id_idx" ON "end_user_sessions"("organization_id", "end_user_id");

-- CreateIndex
CREATE INDEX "end_user_sessions_organization_id_application_id_idx" ON "end_user_sessions"("organization_id", "application_id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_sessions_organization_id_id_key" ON "end_user_sessions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_refresh_tokens_token_hash_key" ON "end_user_refresh_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_refresh_tokens_session_id_family_id_id_key" ON "end_user_refresh_tokens"("session_id", "family_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_refresh_tokens_session_id_family_id_rotated_from_i_key" ON "end_user_refresh_tokens"("session_id", "family_id", "rotated_from_id");

-- AddForeignKey
ALTER TABLE "end_users" ADD CONSTRAINT "end_users_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_identities" ADD CONSTRAINT "end_user_identities_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_sessions" ADD CONSTRAINT "end_user_sessions_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_sessions" ADD CONSTRAINT "end_user_sessions_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_refresh_tokens" ADD CONSTRAINT "end_user_refresh_tokens_organization_id_session_id_fkey" FOREIGN KEY ("organization_id", "session_id") REFERENCES "end_user_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_refresh_tokens" ADD CONSTRAINT "end_user_refresh_tokens_session_id_family_id_rotated_from__fkey" FOREIGN KEY ("session_id", "family_id", "rotated_from_id") REFERENCES "end_user_refresh_tokens"("session_id", "family_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Rules that Prisma cannot express, as in the integrity_checks migration.

-- Unique within an organization, and only among users that are not deleted. A
-- person who was deleted can be added again, as a new user with a new ID.
CREATE UNIQUE INDEX "end_users_normalized_email_idx"
  ON "end_users"("organization_id", "normalized_email") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "end_users_username_idx"
  ON "end_users"("organization_id", "username") WHERE "deleted_at" IS NULL;

ALTER TABLE "end_users"
  ADD CONSTRAINT "end_users_normalized_email_check"
  CHECK ("normalized_email" = lower(btrim("normalized_email")) AND "normalized_email" <> ''),
  -- Without "@", so a username can never be mistaken for someone's email.
  ADD CONSTRAINT "end_users_username_check"
  CHECK ("username" ~ '^[a-z0-9][a-z0-9._-]*$'),
  ADD CONSTRAINT "end_users_phone_number_check"
  CHECK ("phone_number" ~ '^\+[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT "end_users_phone_number_verified_at_check"
  CHECK ("phone_number" IS NOT NULL OR "phone_number_verified_at" IS NULL),
  ADD CONSTRAINT "end_users_profile_check"
  CHECK (jsonb_typeof("profile") = 'object'),
  ADD CONSTRAINT "end_users_metadata_check"
  CHECK (jsonb_typeof("metadata") = 'object');

ALTER TABLE "end_user_identities"
  ADD CONSTRAINT "end_user_identities_provider_check"
  CHECK ("provider" ~ '^[a-z0-9][a-z0-9:_-]*$'),
  ADD CONSTRAINT "end_user_identities_provider_subject_check"
  CHECK ("provider_subject" <> ''),
  ADD CONSTRAINT "end_user_identities_email_check"
  CHECK (
    ("email" IS NULL) = ("normalized_email" IS NULL)
    AND ("email" IS NOT NULL OR "email_verified_at" IS NULL)
    AND "normalized_email" = lower(btrim("normalized_email"))
  );

ALTER TABLE "end_user_sessions"
  ADD CONSTRAINT "end_user_sessions_expires_at_check"
  CHECK ("expires_at" > "created_at");

ALTER TABLE "end_user_refresh_tokens"
  ADD CONSTRAINT "end_user_refresh_tokens_token_hash_check"
  CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "end_user_refresh_tokens_expires_at_check"
  CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "end_user_refresh_tokens_rotated_from_id_check"
  CHECK ("rotated_from_id" <> "id");
