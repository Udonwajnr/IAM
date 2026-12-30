-- CreateEnum
CREATE TYPE "policy_domain" AS ENUM ('CONTROL_PLANE', 'DATA_PLANE');

-- CreateEnum
CREATE TYPE "policy_effect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "policy_status" AS ENUM ('DRAFT', 'ACTIVE', 'DISABLED');

-- CreateTable
CREATE TABLE "authorization_policies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID,
    "domain" "policy_domain" NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "action" VARCHAR(100) NOT NULL,
    "status" "policy_status" NOT NULL DEFAULT 'DRAFT',
    "effect" "policy_effect" NOT NULL,
    "condition" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "active_version_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "authorization_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authorization_policy_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "effect" "policy_effect" NOT NULL,
    "condition" JSONB,
    "activated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authorization_policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "authorization_policies_organization_id_action_idx" ON "authorization_policies"("organization_id", "action");

-- CreateIndex
CREATE INDEX "authorization_policies_organization_id_application_id_idx" ON "authorization_policies"("organization_id", "application_id");

-- CreateIndex
CREATE INDEX "authorization_policies_created_by_user_id_idx" ON "authorization_policies"("created_by_user_id");

-- CreateIndex
CREATE INDEX "authorization_policies_updated_by_user_id_idx" ON "authorization_policies"("updated_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "authorization_policies_organization_id_id_key" ON "authorization_policies"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "authorization_policies_id_active_version_id_key" ON "authorization_policies"("id", "active_version_id");

-- CreateIndex
CREATE INDEX "authorization_policy_versions_activated_by_user_id_idx" ON "authorization_policy_versions"("activated_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "authorization_policy_versions_policy_id_version_key" ON "authorization_policy_versions"("policy_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "authorization_policy_versions_policy_id_id_key" ON "authorization_policy_versions"("policy_id", "id");

-- AddForeignKey
ALTER TABLE "authorization_policies" ADD CONSTRAINT "authorization_policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policies" ADD CONSTRAINT "authorization_policies_organization_id_application_id_fkey" FOREIGN KEY ("organization_id", "application_id") REFERENCES "applications"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policies" ADD CONSTRAINT "authorization_policies_id_active_version_id_fkey" FOREIGN KEY ("id", "active_version_id") REFERENCES "authorization_policy_versions"("policy_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policies" ADD CONSTRAINT "authorization_policies_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policies" ADD CONSTRAINT "authorization_policies_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policy_versions" ADD CONSTRAINT "authorization_policy_versions_organization_id_policy_id_fkey" FOREIGN KEY ("organization_id", "policy_id") REFERENCES "authorization_policies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "authorization_policy_versions" ADD CONSTRAINT "authorization_policy_versions_activated_by_user_id_fkey" FOREIGN KEY ("activated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules that Prisma cannot express.
ALTER TABLE "authorization_policies"
  ADD CONSTRAINT "authorization_policies_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9_-]*$'),
  ADD CONSTRAINT "authorization_policies_action_check"
    CHECK ("action" ~ '^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$'),
  -- A policy for end users belongs to one application, any other to none.
  ADD CONSTRAINT "authorization_policies_domain_check"
    CHECK (("domain" = 'DATA_PLANE') = ("application_id" IS NOT NULL)),
  ADD CONSTRAINT "authorization_policies_condition_check"
    CHECK (jsonb_typeof("condition") = 'object'),
  ADD CONSTRAINT "authorization_policies_active_version_check"
    CHECK (("status" = 'ACTIVE') = ("active_version_id" IS NOT NULL)),
  ADD CONSTRAINT "authorization_policies_deleted_check"
    CHECK ("deleted_at" IS NULL OR "status" <> 'ACTIVE');
ALTER TABLE "authorization_policy_versions"
  ADD CONSTRAINT "authorization_policy_versions_version_check" CHECK ("version" > 0),
  ADD CONSTRAINT "authorization_policy_versions_condition_check"
    CHECK (jsonb_typeof("condition") = 'object');

-- A deleted policy keeps its history, but not its key.
CREATE UNIQUE INDEX "authorization_policies_organization_id_key_key"
  ON "authorization_policies" ("organization_id", "key") WHERE "deleted_at" IS NULL;

-- What was in force must stay known.
CREATE FUNCTION "reject_policy_version_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'authorization_policy_versions is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER "authorization_policy_versions_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "authorization_policy_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_policy_version_change"();
