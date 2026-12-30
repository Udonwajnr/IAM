-- Rules that Prisma's schema language cannot express. Prisma ignores these when
-- it compares the schema with the database, so they are maintained by hand.

-- Canonical forms. Without these, "A@x.com" and "a@x.com" could both exist.
ALTER TABLE "users"
  ADD CONSTRAINT "users_normalized_email_check"
  CHECK ("normalized_email" = lower(btrim("normalized_email")) AND "normalized_email" <> '');

ALTER TABLE "identities"
  ADD CONSTRAINT "identities_provider_check"
  CHECK ("provider" ~ '^[a-z0-9][a-z0-9:_-]*$'),
  ADD CONSTRAINT "identities_provider_subject_check"
  CHECK ("provider_subject" <> '');

ALTER TABLE "organizations"
  ADD CONSTRAINT "organizations_slug_check"
  CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "organizations_metadata_check"
  CHECK (jsonb_typeof("metadata") = 'object');

ALTER TABLE "roles"
  ADD CONSTRAINT "roles_key_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_-]*$');

ALTER TABLE "permissions"
  ADD CONSTRAINT "permissions_key_check"
  CHECK ("key" ~ '^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$');

-- Only an invitation may lack a join date.
ALTER TABLE "memberships"
  ADD CONSTRAINT "memberships_joined_at_check"
  CHECK ("status" = 'INVITED' OR "joined_at" IS NOT NULL);

-- Browser and native applications cannot keep a secret, so they never have one.
ALTER TABLE "applications"
  ADD CONSTRAINT "applications_public_client_secret_check"
  CHECK ("application_type" IN ('WEB', 'MACHINE_TO_MACHINE') OR "client_secret_hash" IS NULL);

-- Secret columns accept only a hex SHA-256 digest. A raw token written by
-- mistake is rejected instead of being stored.
ALTER TABLE "applications"
  ADD CONSTRAINT "applications_client_secret_hash_check"
  CHECK ("client_secret_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "refresh_tokens"
  ADD CONSTRAINT "refresh_tokens_token_hash_check"
  CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "oauth_authorization_codes"
  ADD CONSTRAINT "oauth_authorization_codes_code_hash_check"
  CHECK ("code_hash" ~ '^[0-9a-f]{64}$');

-- PostgreSQL skips a composite foreign key when any of its columns is NULL.
-- Without this check, a session with no organization could reference any
-- application, or one that does not exist.
ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_application_requires_organization_check"
  CHECK ("application_id" IS NULL OR "organization_id" IS NOT NULL),
  ADD CONSTRAINT "sessions_expires_at_check"
  CHECK ("expires_at" > "created_at");

ALTER TABLE "refresh_tokens"
  ADD CONSTRAINT "refresh_tokens_expires_at_check"
  CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "refresh_tokens_rotated_from_id_check"
  CHECK ("rotated_from_id" <> "id");

-- An S256 challenge is always 43 base64url characters (RFC 7636).
ALTER TABLE "oauth_authorization_codes"
  ADD CONSTRAINT "oauth_authorization_codes_expires_at_check"
  CHECK ("expires_at" > "created_at"),
  ADD CONSTRAINT "oauth_authorization_codes_code_challenge_check"
  CHECK ("code_challenge" ~ '^[A-Za-z0-9_-]{43}$');

ALTER TABLE "audit_events"
  ADD CONSTRAINT "audit_events_metadata_check"
  CHECK (jsonb_typeof("metadata") = 'object');

-- Audit events are append-only. This stops application bugs, not an attacker
-- with the table owner's credentials, who could drop the trigger.
CREATE FUNCTION "reject_audit_event_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER "audit_events_append_only"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_event_change"();
