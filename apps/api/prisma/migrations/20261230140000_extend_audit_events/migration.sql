-- Says of every audit event who acted, what kind of event it is and how it
-- ended. Stop the API first: versions before this one cannot write the new
-- columns, and their events would be refused.

-- CreateEnum
CREATE TYPE "audit_actor_type" AS ENUM ('USER', 'END_USER', 'API_CLIENT', 'SYSTEM', 'ANONYMOUS');

-- CreateEnum
CREATE TYPE "audit_category" AS ENUM ('AUTHENTICATION', 'AUTHORIZATION', 'ORGANIZATION', 'MEMBERSHIP', 'IDENTITY', 'APPLICATION', 'SESSION', 'TOKEN', 'OAUTH', 'OIDC', 'SSO', 'MFA', 'SECURITY');

-- CreateEnum
CREATE TYPE "audit_outcome" AS ENUM ('SUCCESS', 'FAILURE', 'DENIED');

-- CreateEnum
CREATE TYPE "audit_severity" AS ENUM ('INFO', 'NOTICE', 'WARNING', 'CRITICAL');

ALTER TABLE "audit_events"
  ADD COLUMN "actor_type" "audit_actor_type",
  ADD COLUMN "actor_id" UUID,
  ADD COLUMN "category" "audit_category",
  ADD COLUMN "outcome" "audit_outcome",
  ADD COLUMN "severity" "audit_severity",
  ADD COLUMN "application_id" UUID,
  ADD COLUMN "session_id" UUID,
  ADD COLUMN "request_id" VARCHAR(64);

-- Older events get the new columns from what they already say. The trigger that
-- forbids changes is off only for this statement, inside this transaction, and
-- nothing that was recorded is changed.
ALTER TABLE "audit_events" DISABLE TRIGGER "audit_events_append_only";

WITH "catalog" ("event_type", "category", "outcome", "severity", "actor") AS (
  VALUES
    ('organization.created', 'ORGANIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('organization.updated', 'ORGANIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('organization.deactivated', 'ORGANIZATION', 'SUCCESS', 'WARNING', 'USER'),
    ('membership.suspended', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('membership.reactivated', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('membership.removed', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('invitation.created', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('invitation.resent', 'MEMBERSHIP', 'SUCCESS', 'INFO', 'USER'),
    ('invitation.revoked', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('invitation.accepted', 'MEMBERSHIP', 'SUCCESS', 'NOTICE', 'USER'),
    ('membership.roles_changed', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('membership.role_assigned', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('membership.role_removed', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('role.created', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('role.updated', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('role.deleted', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('role.permissions_changed', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('authorization.denied', 'AUTHORIZATION', 'DENIED', 'WARNING', 'USER'),
    ('application_role.created', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_role.updated', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_role.deleted', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_role.permissions_changed', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_permission.created', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_permission.updated', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application_permission.deleted', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.role_assigned', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.role_removed', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('policy.created', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('policy.updated', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('policy.validated', 'AUTHORIZATION', 'SUCCESS', 'INFO', 'USER'),
    ('policy.activated', 'AUTHORIZATION', 'SUCCESS', 'WARNING', 'USER'),
    ('policy.disabled', 'AUTHORIZATION', 'SUCCESS', 'WARNING', 'USER'),
    ('policy.deleted', 'AUTHORIZATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.registered', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.updated', 'APPLICATION', 'SUCCESS', 'INFO', 'USER'),
    ('application.oauth_updated', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.secret_generated', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.secret_rotated', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.secret_revoked', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('application.disabled', 'APPLICATION', 'SUCCESS', 'WARNING', 'USER'),
    ('application.enabled', 'APPLICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('oauth.scope_created', 'OAUTH', 'SUCCESS', 'NOTICE', 'USER'),
    ('oauth.scope_updated', 'OAUTH', 'SUCCESS', 'NOTICE', 'USER'),
    ('oauth.scope_deleted', 'OAUTH', 'SUCCESS', 'NOTICE', 'USER'),
    ('oauth.authorization_requested', 'OAUTH', 'SUCCESS', 'INFO', 'ANONYMOUS'),
    ('oauth.authorization_rejected', 'OAUTH', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('oauth.consent_granted', 'OAUTH', 'SUCCESS', 'INFO', 'END_USER'),
    ('oauth.consent_denied', 'OAUTH', 'DENIED', 'INFO', 'END_USER'),
    ('oauth.consent_revoked', 'OAUTH', 'SUCCESS', 'INFO', 'END_USER'),
    ('oauth.code_issued', 'OAUTH', 'SUCCESS', 'INFO', 'END_USER'),
    ('oauth.code_reused', 'OAUTH', 'DENIED', 'CRITICAL', 'API_CLIENT'),
    ('oauth.token_issued', 'OAUTH', 'SUCCESS', 'INFO', 'API_CLIENT'),
    ('oauth.token_rejected', 'OAUTH', 'FAILURE', 'WARNING', 'API_CLIENT'),
    ('oauth.token_revoked', 'OAUTH', 'SUCCESS', 'INFO', 'API_CLIENT'),
    ('oauth.client_authentication_failed', 'OAUTH', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('oidc.id_token_issued', 'OIDC', 'SUCCESS', 'INFO', 'API_CLIENT'),
    ('oidc.userinfo_returned', 'OIDC', 'SUCCESS', 'INFO', 'API_CLIENT'),
    ('oidc.userinfo_rejected', 'OIDC', 'FAILURE', 'WARNING', 'API_CLIENT'),
    ('sso_connection.created', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('sso_connection.updated', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('sso_connection.tested', 'SSO', 'SUCCESS', 'INFO', 'USER'),
    ('sso_connection.activated', 'SSO', 'SUCCESS', 'WARNING', 'USER'),
    ('sso_connection.disabled', 'SSO', 'SUCCESS', 'WARNING', 'USER'),
    ('sso_connection.deleted', 'SSO', 'SUCCESS', 'WARNING', 'USER'),
    ('sso_policy.updated', 'SSO', 'SUCCESS', 'WARNING', 'USER'),
    ('sso.login_started', 'SSO', 'SUCCESS', 'INFO', 'ANONYMOUS'),
    ('sso.login_failed', 'SSO', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('domain.added', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('domain.verified', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('domain.verification_failed', 'SSO', 'FAILURE', 'WARNING', 'USER'),
    ('domain.updated', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('domain.removed', 'SSO', 'SUCCESS', 'NOTICE', 'USER'),
    ('signing_key.activated', 'SECURITY', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('signing_key.rotated', 'SECURITY', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('audit_log.exported', 'SECURITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('security_alert.raised', 'SECURITY', 'SUCCESS', 'WARNING', 'SYSTEM'),
    ('security_alert.acknowledged', 'SECURITY', 'SUCCESS', 'INFO', 'USER'),
    ('security_alert.resolved', 'SECURITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.created', 'IDENTITY', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('user.suspended', 'IDENTITY', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('user.reactivated', 'IDENTITY', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('user.profile_updated', 'IDENTITY', 'SUCCESS', 'INFO', 'USER'),
    ('end_user.registered', 'IDENTITY', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.provisioned', 'IDENTITY', 'SUCCESS', 'INFO', 'SYSTEM'),
    ('end_user.created', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.updated', 'IDENTITY', 'SUCCESS', 'INFO', 'SYSTEM'),
    ('end_user.email_changed', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.suspended', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.reactivated', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.deactivated', 'IDENTITY', 'SUCCESS', 'WARNING', 'USER'),
    ('end_user.identity_added', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('end_user.identity_removed', 'IDENTITY', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.password_set', 'AUTHENTICATION', 'SUCCESS', 'NOTICE', 'SYSTEM'),
    ('user.password_changed', 'AUTHENTICATION', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.login_succeeded', 'AUTHENTICATION', 'SUCCESS', 'INFO', 'USER'),
    ('user.login_failed', 'AUTHENTICATION', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('end_user.login_succeeded', 'AUTHENTICATION', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.login_failed', 'AUTHENTICATION', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('mfa_policy.updated', 'MFA', 'SUCCESS', 'WARNING', 'USER'),
    ('user.mfa_challenged', 'MFA', 'SUCCESS', 'INFO', 'ANONYMOUS'),
    ('user.mfa_failed', 'MFA', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('user.mfa_enrollment_started', 'MFA', 'SUCCESS', 'INFO', 'ANONYMOUS'),
    ('user.mfa_enrolled', 'MFA', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.mfa_disabled', 'MFA', 'SUCCESS', 'WARNING', 'USER'),
    ('user.mfa_recovery_codes_replaced', 'MFA', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.mfa_reset', 'MFA', 'SUCCESS', 'WARNING', 'SYSTEM'),
    ('user.step_up_started', 'MFA', 'SUCCESS', 'INFO', 'USER'),
    ('user.step_up_succeeded', 'MFA', 'SUCCESS', 'INFO', 'USER'),
    ('user.step_up_failed', 'MFA', 'FAILURE', 'WARNING', 'USER'),
    ('end_user.mfa_challenged', 'MFA', 'SUCCESS', 'INFO', 'ANONYMOUS'),
    ('end_user.mfa_failed', 'MFA', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('end_user.mfa_enrollment_started', 'MFA', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.mfa_enrolled', 'MFA', 'SUCCESS', 'NOTICE', 'END_USER'),
    ('end_user.mfa_disabled', 'MFA', 'SUCCESS', 'WARNING', 'END_USER'),
    ('end_user.mfa_recovery_codes_replaced', 'MFA', 'SUCCESS', 'NOTICE', 'END_USER'),
    ('end_user.mfa_reset', 'MFA', 'SUCCESS', 'WARNING', 'USER'),
    ('end_user.step_up_started', 'MFA', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.step_up_succeeded', 'MFA', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.step_up_failed', 'MFA', 'FAILURE', 'WARNING', 'END_USER'),
    ('user.session_created', 'SESSION', 'SUCCESS', 'INFO', 'USER'),
    ('user.session_revoked', 'SESSION', 'SUCCESS', 'INFO', 'USER'),
    ('user.all_sessions_revoked', 'SESSION', 'SUCCESS', 'NOTICE', 'USER'),
    ('user.session_expired', 'SESSION', 'SUCCESS', 'INFO', 'SYSTEM'),
    ('user.refresh_token_rotated', 'TOKEN', 'SUCCESS', 'INFO', 'USER'),
    ('user.refresh_token_reused', 'TOKEN', 'DENIED', 'CRITICAL', 'ANONYMOUS'),
    ('user.token_family_revoked', 'TOKEN', 'SUCCESS', 'WARNING', 'SYSTEM'),
    ('user.refresh_rejected', 'TOKEN', 'FAILURE', 'WARNING', 'ANONYMOUS'),
    ('end_user.session_created', 'SESSION', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.session_revoked', 'SESSION', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.all_sessions_revoked', 'SESSION', 'SUCCESS', 'NOTICE', 'END_USER'),
    ('end_user.session_expired', 'SESSION', 'SUCCESS', 'INFO', 'SYSTEM'),
    ('end_user.refresh_token_rotated', 'TOKEN', 'SUCCESS', 'INFO', 'END_USER'),
    ('end_user.refresh_token_reused', 'TOKEN', 'DENIED', 'CRITICAL', 'ANONYMOUS'),
    ('end_user.token_family_revoked', 'TOKEN', 'SUCCESS', 'WARNING', 'SYSTEM'),
    ('end_user.refresh_rejected', 'TOKEN', 'FAILURE', 'WARNING', 'ANONYMOUS')
), "links" AS (
  SELECT
    e."id",
    -- Text that is not an ID stays where it is, in the metadata.
    CASE WHEN COALESCE(e."metadata"->>'applicationId', CASE WHEN e."resource_type" = 'application' THEN e."resource_id" END) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN COALESCE(e."metadata"->>'applicationId', e."resource_id")::uuid END AS "application_id",
    CASE WHEN COALESCE(e."metadata"->>'sessionId', CASE WHEN e."resource_type" IN ('session', 'end_user_session') THEN e."resource_id" END) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN COALESCE(e."metadata"->>'sessionId', e."resource_id")::uuid END AS "session_id",
    CASE WHEN COALESCE(e."metadata"->>'endUserId', CASE WHEN e."resource_type" = 'end_user' THEN e."resource_id" END) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN COALESCE(e."metadata"->>'endUserId', e."resource_id")::uuid END AS "end_user_id",
    left(e."metadata"->>'requestId', 64) AS "request_id"
  FROM "audit_events" e
), "resolved" AS (
  SELECT
    e."id", l."application_id", l."session_id", l."request_id",
    COALESCE(c."category", 'SECURITY') AS "category",
    COALESCE(c."outcome", 'SUCCESS') AS "outcome",
    COALESCE(c."severity", 'INFO') AS "severity",
    CASE
      WHEN e."actor_user_id" IS NOT NULL THEN 'USER'
      WHEN l."request_id" IS NULL OR c."actor" = 'SYSTEM' THEN 'SYSTEM'
      -- End users and applications belong to an organization. An event without one cannot name them.
      WHEN e."organization_id" IS NULL THEN 'ANONYMOUS'
      WHEN c."actor" = 'END_USER' AND l."end_user_id" IS NOT NULL THEN 'END_USER'
      WHEN c."actor" = 'API_CLIENT' AND l."application_id" IS NOT NULL THEN 'API_CLIENT'
      ELSE 'ANONYMOUS'
    END AS "actor_type",
    l."end_user_id", e."actor_user_id"
  FROM "audit_events" e
  JOIN "links" l ON l."id" = e."id"
  LEFT JOIN "catalog" c ON c."event_type" = e."event_type"
)
UPDATE "audit_events" e
SET
  "actor_type" = r."actor_type"::"audit_actor_type",
  "actor_id" = CASE r."actor_type"
    WHEN 'USER' THEN r."actor_user_id"
    WHEN 'END_USER' THEN r."end_user_id"
    WHEN 'API_CLIENT' THEN r."application_id"
  END,
  "category" = r."category"::"audit_category",
  "outcome" = r."outcome"::"audit_outcome",
  "severity" = r."severity"::"audit_severity",
  "application_id" = r."application_id",
  "session_id" = r."session_id",
  "request_id" = r."request_id"
FROM "resolved" r
WHERE r."id" = e."id";

ALTER TABLE "audit_events" ENABLE TRIGGER "audit_events_append_only";

ALTER TABLE "audit_events"
  ALTER COLUMN "actor_type" SET NOT NULL,
  ALTER COLUMN "category" SET NOT NULL,
  ALTER COLUMN "outcome" SET NOT NULL,
  ALTER COLUMN "severity" SET NOT NULL,
  -- An administrative user is always named, and nobody else is named as one.
  ADD CONSTRAINT "audit_events_actor_check" CHECK (
    CASE "actor_type"
      WHEN 'USER' THEN "actor_user_id" IS NOT NULL AND "actor_id" IS NOT DISTINCT FROM "actor_user_id"
      WHEN 'END_USER' THEN "actor_user_id" IS NULL AND "actor_id" IS NOT NULL AND "organization_id" IS NOT NULL
      WHEN 'API_CLIENT' THEN "actor_user_id" IS NULL AND "actor_id" IS NOT NULL AND "organization_id" IS NOT NULL
      ELSE "actor_user_id" IS NULL AND "actor_id" IS NULL
    END);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_actor_id_created_at_id_idx" ON "audit_events"("organization_id", "actor_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_category_created_at_id_idx" ON "audit_events"("organization_id", "category", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_event_type_created_at_id_idx" ON "audit_events"("organization_id", "event_type", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_resource_type_resource_id_crea_idx" ON "audit_events"("organization_id", "resource_type", "resource_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_application_id_created_at_id_idx" ON "audit_events"("organization_id", "application_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_events_organization_id_request_id_idx" ON "audit_events"("organization_id", "request_id");

-- CreateIndex
CREATE INDEX "audit_events_event_type_created_at_idx" ON "audit_events"("event_type", "created_at");

-- Most events are successes, so an index of the others stays small.
CREATE INDEX "audit_events_unsuccessful_idx"
  ON "audit_events"("organization_id", "outcome", "created_at" DESC, "id" DESC)
  WHERE "outcome" <> 'SUCCESS';
