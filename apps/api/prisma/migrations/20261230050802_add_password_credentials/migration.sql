-- CreateTable
CREATE TABLE "user_password_credentials" (
    "identity_id" UUID NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_password_credentials_pkey" PRIMARY KEY ("identity_id")
);

-- CreateTable
CREATE TABLE "end_user_password_credentials" (
    "identity_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "end_user_password_credentials_pkey" PRIMARY KEY ("identity_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "end_user_password_credentials_organization_id_identity_id_key" ON "end_user_password_credentials"("organization_id", "identity_id");

-- CreateIndex
CREATE UNIQUE INDEX "end_user_identities_organization_id_id_key" ON "end_user_identities"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "user_password_credentials" ADD CONSTRAINT "user_password_credentials_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "identities"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "end_user_password_credentials" ADD CONSTRAINT "end_user_password_credentials_organization_id_identity_id_fkey" FOREIGN KEY ("organization_id", "identity_id") REFERENCES "end_user_identities"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;


-- Rules that Prisma cannot express, as in the integrity_checks migration.

-- Only an Argon2id string is accepted, so a plaintext password written by
-- mistake is rejected instead of being stored.
ALTER TABLE "user_password_credentials"
  ADD CONSTRAINT "user_password_credentials_password_hash_check"
  CHECK ("password_hash" LIKE '$argon2id$%');
ALTER TABLE "end_user_password_credentials"
  ADD CONSTRAINT "end_user_password_credentials_password_hash_check"
  CHECK ("password_hash" LIKE '$argon2id$%');

-- "local" is IdentityHub's own password sign-in. Its subject is the account's
-- ID, so together with the unique key an account has at most one.
ALTER TABLE "identities"
  ADD CONSTRAINT "identities_local_subject_check"
  CHECK ("provider" <> 'local' OR "provider_subject" = "user_id"::text);
ALTER TABLE "end_user_identities"
  ADD CONSTRAINT "end_user_identities_local_subject_check"
  CHECK ("provider" <> 'local' OR "provider_subject" = "end_user_id"::text);
