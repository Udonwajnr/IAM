-- Permissions for policies and for updating applications. Safe to run again: it
-- only adds what is missing, and touches no role that a customer made.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'applications:update', 'Update applications', 'Change applications, where a policy allows it'),
  (gen_random_uuid(), 'policies:read', 'View policies', 'View policies and their versions'),
  (gen_random_uuid(), 'policies:create', 'Create policies', 'Validate policies and create drafts'),
  (gen_random_uuid(), 'policies:update', 'Update policies', 'Change drafts, without affecting decisions'),
  (gen_random_uuid(), 'policies:activate', 'Activate policies', 'Put drafts into force'),
  (gen_random_uuid(), 'policies:disable', 'Disable policies', 'Take policies out of force'),
  (gen_random_uuid(), 'policies:delete', 'Delete policies', 'Delete policies that are not in force'),
  (gen_random_uuid(), 'policies:evaluate', 'Explain decisions', 'See what someone may do, and which policies decide it')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('owner', ARRAY['applications:update', 'policies:read', 'policies:create', 'policies:update',
    'policies:activate', 'policies:disable', 'policies:delete', 'policies:evaluate']),
  ('admin', ARRAY['applications:update', 'policies:read', 'policies:create', 'policies:update',
    'policies:activate', 'policies:disable', 'policies:delete', 'policies:evaluate']),
  ('developer', ARRAY['applications:update', 'policies:read']),
  ('security-admin', ARRAY['policies:read', 'policies:create', 'policies:update',
    'policies:activate', 'policies:disable', 'policies:delete', 'policies:evaluate'])
) AS g ("role_key", "permission_keys")
JOIN "roles" r ON r."key" = g."role_key" AND r."is_system"
JOIN "permissions" p ON p."key" = ANY (g."permission_keys")
ON CONFLICT DO NOTHING;
