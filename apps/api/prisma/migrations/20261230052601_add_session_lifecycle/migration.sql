-- CreateEnum
CREATE TYPE "session_revocation_reason" AS ENUM ('SIGNED_OUT', 'REVOKED_BY_OWNER', 'TOKEN_REUSE', 'PASSWORD_CHANGED', 'IDENTITY_REMOVED', 'ACCOUNT_SUSPENDED', 'ACCOUNT_DELETED', 'MEMBERSHIP_SUSPENDED', 'ORGANIZATION_DEACTIVATED');

-- AlterTable
ALTER TABLE "end_user_sessions" ADD COLUMN     "idle_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_refreshed_at" TIMESTAMPTZ(3),
ADD COLUMN     "revoked_reason" "session_revocation_reason";

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "idle_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_refreshed_at" TIMESTAMPTZ(3),
ADD COLUMN     "revoked_reason" "session_revocation_reason";


-- Sessions that already exist had no idle limit, so they keep their absolute one.
UPDATE "end_user_sessions" SET "idle_expires_at" = "expires_at";
UPDATE "sessions" SET "idle_expires_at" = "expires_at";
ALTER TABLE "end_user_sessions" ALTER COLUMN "idle_expires_at" SET NOT NULL;
ALTER TABLE "sessions" ALTER COLUMN "idle_expires_at" SET NOT NULL;

-- Rules that Prisma cannot express, as in the integrity_checks migration.

ALTER TABLE "end_user_sessions"
  ADD CONSTRAINT "end_user_sessions_idle_expires_at_check"
  CHECK ("idle_expires_at" <= "expires_at"),
  ADD CONSTRAINT "end_user_sessions_revoked_reason_check"
  CHECK ("revoked_reason" IS NULL OR "revoked_at" IS NOT NULL);
ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_idle_expires_at_check"
  CHECK ("idle_expires_at" <= "expires_at"),
  ADD CONSTRAINT "sessions_revoked_reason_check"
  CHECK ("revoked_reason" IS NULL OR "revoked_at" IS NOT NULL);
