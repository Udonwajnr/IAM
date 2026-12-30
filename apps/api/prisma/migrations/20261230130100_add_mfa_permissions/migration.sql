-- Permissions for multi-factor authentication. Safe to run again: it only adds
-- what is missing, and touches no role that a customer made. Resetting a second
-- factor can let someone else in, so only owners and administrators get that.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'mfa-policy:read', 'View the second factor policy', 'View who must have a second factor'),
  (gen_random_uuid(), 'mfa-policy:update', 'Change the second factor policy', 'Decide which members and end users must have a second factor'),
  (gen_random_uuid(), 'end-users:reset-mfa', 'Reset second factors', 'Remove the second factor of an end user who has lost it')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('owner', ARRAY['mfa-policy:read', 'mfa-policy:update', 'end-users:reset-mfa']),
  ('admin', ARRAY['mfa-policy:read', 'mfa-policy:update', 'end-users:reset-mfa']),
  ('security-admin', ARRAY['mfa-policy:read'])
) AS g ("role_key", "permission_keys")
JOIN "roles" r ON r."key" = g."role_key" AND r."is_system"
JOIN "permissions" p ON p."key" = ANY (g."permission_keys")
ON CONFLICT DO NOTHING;
