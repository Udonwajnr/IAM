-- Permissions for single sign-on. Safe to run again: it only adds what is
-- missing, and touches no role that a customer made. Whoever manages a connection
-- decides who can sign in as whom, so only owners and administrators get that.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'sso-connections:read', 'View single sign-on', 'View identity providers and the single sign-on policy'),
  (gen_random_uuid(), 'sso-connections:create', 'Add identity providers', 'Add connections to identity providers'),
  (gen_random_uuid(), 'sso-connections:manage', 'Manage identity providers', 'Change, test, activate, disable and delete connections'),
  (gen_random_uuid(), 'sso-policy:update', 'Change the single sign-on policy', 'Require single sign-on, and choose the default connection'),
  (gen_random_uuid(), 'domains:read', 'View domains', 'View the email domains of the organization'),
  (gen_random_uuid(), 'domains:manage', 'Manage domains', 'Add, verify, route and remove email domains')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('owner', ARRAY['sso-connections:read', 'sso-connections:create', 'sso-connections:manage',
    'sso-policy:update', 'domains:read', 'domains:manage']),
  ('admin', ARRAY['sso-connections:read', 'sso-connections:create', 'sso-connections:manage',
    'sso-policy:update', 'domains:read', 'domains:manage']),
  ('security-admin', ARRAY['sso-connections:read', 'domains:read'])
) AS g ("role_key", "permission_keys")
JOIN "roles" r ON r."key" = g."role_key" AND r."is_system"
JOIN "permissions" p ON p."key" = ANY (g."permission_keys")
ON CONFLICT DO NOTHING;
