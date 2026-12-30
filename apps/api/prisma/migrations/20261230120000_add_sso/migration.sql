-- CreateEnum
CREATE TYPE "sso_protocol" AS ENUM ('OIDC', 'SAML');

-- CreateEnum
CREATE TYPE "sso_provider_type" AS ENUM ('ENTRA_ID', 'OKTA', 'GOOGLE_WORKSPACE', 'OTHER');

-- CreateEnum
CREATE TYPE "sso_connection_status" AS ENUM ('DRAFT', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "sso_enforcement" AS ENUM ('OPTIONAL', 'REQUIRED');

-- AlterEnum
ALTER TYPE "session_revocation_reason" ADD VALUE 'SSO_REQUIRED';
ALTER TYPE "session_revocation_reason" ADD VALUE 'SSO_CONNECTION_DISABLED';

-- AlterTable
ALTER TABLE "end_user_identities" ADD COLUMN     "issuer" VARCHAR(1024),
ADD COLUMN     "last_authenticated_at" TIMESTAMPTZ(3),
ADD COLUMN     "sso_connection_id" UUID;

-- AlterTable
ALTER TABLE "end_user_sessions" ADD COLUMN     "sso_connection_id" UUID;

-- AlterTable
ALTER TABLE "oauth_authorization_codes" ADD COLUMN     "sso_connection_id" UUID;

-- CreateTable
CREATE TABLE "sso_connections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "protocol" "sso_protocol" NOT NULL,
    "provider_type" "sso_provider_type" NOT NULL DEFAULT 'OTHER',
    "status" "sso_connection_status" NOT NULL DEFAULT 'DRAFT',
    "issuer" VARCHAR(1024),
    "client_id" VARCHAR(255),
    "client_secret_encrypted" TEXT,
    "client_secret_updated_at" TIMESTAMPTZ(3),
    "client_auth_method" "token_endpoint_auth_method",
    "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "uses_user_info" BOOLEAN NOT NULL DEFAULT false,
    "sso_url" VARCHAR(2000),
    "signing_certificates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "subject_attribute" VARCHAR(255),
    "attribute_mapping" JSONB NOT NULL DEFAULT '{}',
    "creates_end_users" BOOLEAN NOT NULL DEFAULT false,
    "updates_profiles" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "sso_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sso_policies" (
    "organization_id" UUID NOT NULL,
    "enforcement" "sso_enforcement" NOT NULL DEFAULT 'OPTIONAL',
    "default_connection_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sso_policies_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "organization_domains" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "domain" VARCHAR(253) NOT NULL,
    "verification_token" VARCHAR(43) NOT NULL,
    "verified_at" TIMESTAMPTZ(3),
    "sso_connection_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_domains_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sso_connections_created_by_user_id_idx" ON "sso_connections"("created_by_user_id");

-- CreateIndex
CREATE INDEX "sso_connections_updated_by_user_id_idx" ON "sso_connections"("updated_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sso_connections_organization_id_id_key" ON "sso_connections"("organization_id", "id");

-- CreateIndex
CREATE INDEX "sso_policies_organization_id_default_connection_id_idx" ON "sso_policies"("organization_id", "default_connection_id");

-- CreateIndex
CREATE INDEX "organization_domains_organization_id_sso_connection_id_idx" ON "organization_domains"("organization_id", "sso_connection_id");

-- CreateIndex
CREATE INDEX "organization_domains_created_by_user_id_idx" ON "organization_domains"("created_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_domains_organization_id_id_key" ON "organization_domains"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_domains_organization_id_domain_key" ON "organization_domains"("organization_id", "domain");

-- CreateIndex
CREATE INDEX "end_user_identities_organization_id_sso_connection_id_idx" ON "end_user_identities"("organization_id", "sso_connection_id");

-- CreateIndex
CREATE INDEX "end_user_sessions_organization_id_sso_connection_id_idx" ON "end_user_sessions"("organization_id", "sso_connection_id");

-- CreateIndex
CREATE INDEX "oauth_authorization_codes_organization_id_sso_connection_id_idx" ON "oauth_authorization_codes"("organization_id", "sso_connection_id");

-- AddForeignKey
ALTER TABLE "end_user_identities" ADD CONSTRAINT "end_user_identities_organization_id_sso_connection_id_fkey" FOREIGN KEY ("organization_id", "sso_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_sessions" ADD CONSTRAINT "end_user_sessions_organization_id_sso_connection_id_fkey" FOREIGN KEY ("organization_id", "sso_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_organization_id_sso_connection_i_fkey" FOREIGN KEY ("organization_id", "sso_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sso_connections" ADD CONSTRAINT "sso_connections_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sso_policies" ADD CONSTRAINT "sso_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sso_policies" ADD CONSTRAINT "sso_policies_organization_id_default_connection_id_fkey" FOREIGN KEY ("organization_id", "default_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "organization_domains" ADD CONSTRAINT "organization_domains_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "organization_domains" ADD CONSTRAINT "organization_domains_organization_id_sso_connection_id_fkey" FOREIGN KEY ("organization_id", "sso_connection_id") REFERENCES "sso_connections"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "organization_domains" ADD CONSTRAINT "organization_domains_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules that Prisma cannot express.
CREATE UNIQUE INDEX "sso_connections_name_idx"
  ON "sso_connections" ("organization_id", "name") WHERE "deleted_at" IS NULL;

ALTER TABLE "sso_connections"
  -- The fields of one protocol never hold values of the other.
  ADD CONSTRAINT "sso_connections_protocol_check"
    CHECK (CASE "protocol"
      WHEN 'OIDC' THEN "sso_url" IS NULL AND "signing_certificates" = '{}'
        AND "subject_attribute" IS NULL
      ELSE "client_id" IS NULL AND "client_secret_encrypted" IS NULL
        AND "client_auth_method" IS NULL AND "scopes" = '{}' AND NOT "uses_user_info"
    END),
  -- COALESCE, because a CHECK also passes when the result is NULL.
  ADD CONSTRAINT "sso_connections_active_check"
    CHECK ("status" <> 'ACTIVE' OR ("deleted_at" IS NULL AND COALESCE(CASE "protocol"
      WHEN 'OIDC' THEN "issuer" IS NOT NULL AND "client_id" IS NOT NULL
        AND "client_auth_method" IS NOT NULL AND 'openid' = ANY ("scopes")
        AND ("client_auth_method" = 'NONE') = ("client_secret_encrypted" IS NULL)
      ELSE "issuer" IS NOT NULL AND "sso_url" IS NOT NULL
        AND cardinality("signing_certificates") > 0
    END, false))),
  -- Encrypted by secret-box.js: version, key, nonce, tag and text.
  ADD CONSTRAINT "sso_connections_client_secret_check"
    CHECK ("client_secret_encrypted" ~ '^v1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'),
  ADD CONSTRAINT "sso_connections_client_secret_updated_at_check"
    CHECK (("client_secret_encrypted" IS NULL) = ("client_secret_updated_at" IS NULL)),
  ADD CONSTRAINT "sso_connections_deleted_check"
    CHECK ("deleted_at" IS NULL OR "client_secret_encrypted" IS NULL),
  ADD CONSTRAINT "sso_connections_attribute_mapping_check"
    CHECK (jsonb_typeof("attribute_mapping") = 'object');

ALTER TABLE "end_user_identities"
  ADD CONSTRAINT "end_user_identities_sso_check"
    CHECK (COALESCE(CASE
      WHEN "sso_connection_id" IS NULL THEN "issuer" IS NULL AND "provider" NOT LIKE 'sso:%'
      ELSE "issuer" IS NOT NULL AND "provider" = 'sso:' || "sso_connection_id"::text
    END, false));

ALTER TABLE "organization_domains"
  ADD CONSTRAINT "organization_domains_domain_check"
    CHECK ("domain" ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  ADD CONSTRAINT "organization_domains_verification_token_check"
    CHECK ("verification_token" ~ '^[A-Za-z0-9_-]{43}$'),
  -- Routing starts with verification.
  ADD CONSTRAINT "organization_domains_sso_connection_check"
    CHECK ("sso_connection_id" IS NULL OR "verified_at" IS NOT NULL);

-- One organization at most can have a domain verified.
CREATE UNIQUE INDEX "organization_domains_verified_idx"
  ON "organization_domains" ("domain") WHERE "verified_at" IS NOT NULL;

-- A provider may leave out when and how someone signed in. That stays unknown
-- instead of being made up. For passwords both are always known together.
ALTER TABLE "end_user_sessions"
  DROP CONSTRAINT "end_user_sessions_authentication_check",
  ADD CONSTRAINT "end_user_sessions_authentication_check"
    CHECK ("sso_connection_id" IS NOT NULL
      OR ("authenticated_at" IS NULL) = ("authentication_methods" = '{}'));

ALTER TABLE "oauth_authorization_codes"
  DROP CONSTRAINT "oauth_authorization_codes_authentication_check",
  ADD CONSTRAINT "oauth_authorization_codes_authentication_check"
    CHECK ("sso_connection_id" IS NOT NULL
      OR ("authenticated_at" IS NULL) = ("authentication_methods" = '{}'));
