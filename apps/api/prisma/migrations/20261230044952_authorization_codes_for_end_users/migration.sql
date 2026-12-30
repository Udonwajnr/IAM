-- Authorization codes are issued to end users of an application, not to the
-- people who manage the organization, so they no longer refer to a user and
-- membership.
--
-- No released version issues codes, so the table must be empty. An existing row
-- could not be converted, because an administrator is not an end user. Stop
-- instead of deleting something unexpected. Nothing in this file is applied then.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "oauth_authorization_codes") THEN
    RAISE EXCEPTION 'oauth_authorization_codes is not empty. Review its rows, and delete them before applying this migration.';
  END IF;
END;
$$;

-- DropForeignKey
ALTER TABLE "oauth_authorization_codes" DROP CONSTRAINT "oauth_authorization_codes_user_id_organization_id_fkey";

-- DropIndex
DROP INDEX "oauth_authorization_codes_user_id_organization_id_idx";

-- AlterTable
ALTER TABLE "oauth_authorization_codes" DROP COLUMN "user_id",
ADD COLUMN     "end_user_id" UUID NOT NULL;

-- CreateIndex
CREATE INDEX "oauth_authorization_codes_organization_id_end_user_id_idx" ON "oauth_authorization_codes"("organization_id", "end_user_id");

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_organization_id_end_user_id_fkey" FOREIGN KEY ("organization_id", "end_user_id") REFERENCES "end_users"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
