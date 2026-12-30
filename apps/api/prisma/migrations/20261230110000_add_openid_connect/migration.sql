-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "subject_sector_id" UUID;

-- AlterTable
ALTER TABLE "end_user_sessions" ADD COLUMN     "authenticated_at" TIMESTAMPTZ(3),
ADD COLUMN     "authentication_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "oauth_authorization_codes" ADD COLUMN     "authenticated_at" TIMESTAMPTZ(3),
ADD COLUMN     "authentication_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "nonce" VARCHAR(500);

-- CreateTable
CREATE TABLE "subject_sectors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "identifier" VARCHAR(253) NOT NULL,
    "secret" VARCHAR(43) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subject_sectors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subject_sectors_organization_id_identifier_key" ON "subject_sectors"("organization_id", "identifier");

-- CreateIndex
CREATE UNIQUE INDEX "subject_sectors_organization_id_id_key" ON "subject_sectors"("organization_id", "id");

-- CreateIndex
CREATE INDEX "applications_organization_id_subject_sector_id_idx" ON "applications"("organization_id", "subject_sector_id");

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_organization_id_subject_sector_id_fkey" FOREIGN KEY ("organization_id", "subject_sector_id") REFERENCES "subject_sectors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subject_sectors" ADD CONSTRAINT "subject_sectors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- What is already known: passwords are the only way to sign in so far, and these
-- sessions start right after the password was checked. Sessions of clients do not
-- say when that was, so theirs stays empty.
UPDATE "end_user_sessions"
SET "authenticated_at" = "created_at", "authentication_methods" = ARRAY['pwd']
WHERE "type" IN ('DIRECT', 'BROWSER');

-- Rules that Prisma cannot express.
ALTER TABLE "end_user_sessions"
  ADD CONSTRAINT "end_user_sessions_authentication_check"
    CHECK (("authenticated_at" IS NULL) = ("authentication_methods" = '{}'));

ALTER TABLE "oauth_authorization_codes"
  ADD CONSTRAINT "oauth_authorization_codes_authentication_check"
    CHECK (("authenticated_at" IS NULL) = ("authentication_methods" = '{}')),
  ADD CONSTRAINT "oauth_authorization_codes_nonce_check"
    CHECK ("nonce" IS NULL OR ('openid' = ANY ("scopes") AND "consumed_at" IS NULL));

-- The scopes of OpenID Connect never depend on a permission of the application.
ALTER TABLE "oauth_scopes"
  DROP CONSTRAINT "oauth_scopes_key_check",
  ADD CONSTRAINT "oauth_scopes_key_check"
    CHECK ("key" ~ '^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$'
      OR ("key" IN ('openid', 'profile', 'email') AND "permission_id" IS NULL));

ALTER TABLE "subject_sectors"
  ADD CONSTRAINT "subject_sectors_identifier_check"
    CHECK ("identifier" ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'),
  ADD CONSTRAINT "subject_sectors_secret_check"
    CHECK ("secret" ~ '^[A-Za-z0-9_-]{43}$');

-- Changing either would silently give every end user a new subject identifier.
CREATE FUNCTION "reject_subject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'subject identifiers cannot be changed (%)', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "subject_sectors_immutable"
  BEFORE UPDATE ON "subject_sectors"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_subject_change"();

CREATE TRIGGER "applications_subject_immutable"
  BEFORE UPDATE ON "applications"
  FOR EACH ROW WHEN (OLD."subject_sector_id" IS DISTINCT FROM NEW."subject_sector_id")
  EXECUTE FUNCTION "reject_subject_change"();
