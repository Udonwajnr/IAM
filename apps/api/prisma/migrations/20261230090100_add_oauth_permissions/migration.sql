-- Permissions for OAuth clients and consents. Safe to run again: it only adds
-- what is missing, and touches no role that a customer made.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'applications:read', 'View applications', 'View applications and their OAuth settings'),
  (gen_random_uuid(), 'applications:create', 'Register applications', 'Register applications as OAuth clients'),
  (gen_random_uuid(), 'applications:manage-oauth', 'Configure OAuth', 'Change redirect URIs, grant types and scopes'),
  (gen_random_uuid(), 'applications:manage-secrets', 'Manage client secrets', 'Generate, rotate and revoke client secrets'),
  (gen_random_uuid(), 'applications:disable', 'Disable applications', 'Disable applications, and enable them again'),
  (gen_random_uuid(), 'end-users:manage-consents', 'Manage consents', 'View and revoke what end users allowed applications to do')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('owner', ARRAY['applications:read', 'applications:create', 'applications:manage-oauth',
    'applications:manage-secrets', 'applications:disable', 'end-users:manage-consents']),
  ('admin', ARRAY['applications:read', 'applications:create', 'applications:manage-oauth',
    'applications:manage-secrets', 'applications:disable', 'end-users:manage-consents']),
  ('developer', ARRAY['applications:read', 'applications:create', 'applications:manage-oauth',
    'applications:manage-secrets']),
  ('security-admin', ARRAY['applications:read', 'applications:disable', 'end-users:manage-consents'])
) AS g ("role_key", "permission_keys")
JOIN "roles" r ON r."key" = g."role_key" AND r."is_system"
JOIN "permissions" p ON p."key" = ANY (g."permission_keys")
ON CONFLICT DO NOTHING;
