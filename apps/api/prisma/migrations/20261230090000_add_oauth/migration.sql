-- CreateEnum
CREATE TYPE "oauth_grant_type" AS ENUM ('AUTHORIZATION_CODE', 'REFRESH_TOKEN');

-- CreateEnum
CREATE TYPE "token_endpoint_auth_method" AS ENUM ('NONE', 'CLIENT_SECRET_BASIC', 'CLIENT_SECRET_POST');

-- CreateEnum
CREATE TYPE "end_user_session_type" AS ENUM ('DIRECT', 'BROWSER', 'OAUTH');

-- AlterEnum
ALTER TYPE "session_revocation_reason" ADD VALUE 'REVOKED_BY_CLIENT';
ALTER TYPE "session_revocation_reason" ADD VALUE 'CONSENT_REVOKED';
ALTER TYPE "session_revocation_reason" ADD VALUE 'CODE_REUSED';

-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "client_secret_created_at" TIMESTAMPTZ(3),
ADD COLUMN     "grant_types" "oauth_grant_type"[] NOT NULL DEFAULT ARRAY[]::"oauth_grant_type"[],
ADD COLUMN     "previous_client_secret_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "previous_client_secret_hash" VARCHAR(64),
ADD COLUMN     "token_endpoint_auth_method" "token_endpoint_auth_method";

-- What each type of existing application can do. None of them can use OAuth
-- until its redirect URIs and grant types are configured.
UPDATE "applications" SET "token_endpoint_auth_method" =
  CASE WHEN "application_type" IN ('SPA', 'NATIVE') THEN 'NONE' ELSE 'CLIENT_SECRET_BASIC' END::"token_endpoint_auth_method";
ALTER TABLE "applications" ALTER COLUMN "token_endpoint_auth_method" SET NOT NULL;

-- AlterTable
ALTER TABLE "end_user_sessions" ADD COLUMN     "browser_token_hash" VARCHAR(64),
ADD COLUMN     "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "type" "end_user_session_type" NOT NULL DEFAULT 'DIRECT';

-- AlterTable
ALTER TABLE "oauth_authorization_codes" ADD COLUMN     "session_id" UUID;

-- CreateTable
CREATE TABLE "oauth_scopes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "permission_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "oauth_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_consents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "end_user_id" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_consent_scopes" (
    "consent_id" UUID NOT NULL,
    "scope_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,

    CONSTRAINT "oauth_consent_scopes_pkey" PRIMARY KEY ("consent_id","scope_id")
);

-- CreateIndex
CREATE INDEX "oauth_scopes_permission_id_idx" ON "oauth_scopes"("permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_scopes_application_id_key_key" ON "oauth_scopes"("application_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_scopes_organization_id_application_id_id_key" ON "oauth_scopes"("organization_id", "application_id", "id");

-- CreateIndex
CREATE INDEX "oauth_consents_organization_id_application_id_idx" ON "oauth_consents"("organization_id", "application_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_consents_end_user_id_application_id_key" ON "oauth_consents"("end_user_id", "application_id");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_consents_organization_id_application_id_id_key" ON "oauth_consents"("organization_id", "application_id", "id");

-- CreateIndex
CREATE INDEX "oauth_consent_scopes_scope_id_idx" ON "oauth_consent_scopes"("scope_id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_sessions_browser_token_hash_key" ON "end_user_sessions"("browser_token_hash");

-- CreateIndex
CREATE INDEX "oauth_authorization_codes_session_id_idx" ON "oauth_authorization_codes"("session_id");

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_organization_id_session_id_fkey" FOREIGN KEY ("organization_id", "session_id") REFERENCES "end_user_sessions"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_scopes" ADD CONSTRAINT "oauth_scopes_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_scopes" ADD CONSTRAINT "oauth_scopes_permission_fkey" FOREIGN KEY ("organization_id", "application_id", "permission_id") REFERENCES "application_permissions"("organization_id", "application_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_consents" ADD CONSTRAINT "oauth_consents_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_consents" ADD CONSTRAINT "oauth_consents_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_consent_scopes" ADD CONSTRAINT "oauth_consent_scopes_consent_fkey" FOREIGN KEY ("organization_id", "application_id", "consent_id") REFERENCES "oauth_consents"("organization_id", "application_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_consent_scopes" ADD CONSTRAINT "oauth_consent_scopes_scope_fkey" FOREIGN KEY ("organization_id", "application_id", "scope_id") REFERENCES "oauth_scopes"("organization_id", "application_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Rules that Prisma cannot express.
ALTER TABLE "applications"
  DROP CONSTRAINT "applications_public_client_secret_check",
  ADD CONSTRAINT "applications_public_client_secret_check"
    CHECK ("application_type" IN ('WEB', 'MACHINE_TO_MACHINE')
      OR ("client_secret_hash" IS NULL AND "previous_client_secret_hash" IS NULL)),
  ADD CONSTRAINT "applications_token_endpoint_auth_method_check"
    CHECK (("application_type" IN ('SPA', 'NATIVE')) = ("token_endpoint_auth_method" = 'NONE')),
  ADD CONSTRAINT "applications_previous_client_secret_hash_check"
    CHECK ("previous_client_secret_hash" ~ '^[0-9a-f]{64}$'),
  -- An old secret always has an end, and never outlives the current one.
  ADD CONSTRAINT "applications_previous_client_secret_check"
    CHECK (("previous_client_secret_hash" IS NULL) = ("previous_client_secret_expires_at" IS NULL)
      AND ("previous_client_secret_hash" IS NULL OR "client_secret_hash" IS NOT NULL)),
  -- Services have no end user who could authorize them.
  ADD CONSTRAINT "applications_grant_types_check"
    CHECK (("application_type" <> 'MACHINE_TO_MACHINE' OR "grant_types" = '{}')
      AND (NOT 'REFRESH_TOKEN' = ANY ("grant_types") OR 'AUTHORIZATION_CODE' = ANY ("grant_types")));

ALTER TABLE "end_user_sessions"
  ADD CONSTRAINT "end_user_sessions_browser_token_hash_check"
    CHECK ("browser_token_hash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "end_user_sessions_type_check"
    CHECK (("type" = 'BROWSER') = ("browser_token_hash" IS NOT NULL)
      AND ("type" = 'OAUTH' OR "scopes" = '{}'));

ALTER TABLE "oauth_authorization_codes"
  ADD CONSTRAINT "oauth_authorization_codes_session_id_check"
    CHECK ("session_id" IS NULL OR "consumed_at" IS NOT NULL);

ALTER TABLE "oauth_scopes"
  ADD CONSTRAINT "oauth_scopes_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$');
