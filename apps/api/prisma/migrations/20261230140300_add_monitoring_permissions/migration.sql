-- Permissions for the audit log, security alerts and the sessions of end users.
-- Safe to run again: it only adds what is missing, and touches no role that a
-- customer made. Developers get none, because all three show personal data.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'audit-logs:read', 'View the audit log', 'View who did what in the organization and its applications'),
  (gen_random_uuid(), 'audit-logs:export', 'Export the audit log', 'Download events of the audit log'),
  (gen_random_uuid(), 'security-alerts:read', 'View security alerts', 'View what the monitoring rules found'),
  (gen_random_uuid(), 'security-alerts:manage', 'Manage security alerts', 'Acknowledge and resolve security alerts'),
  (gen_random_uuid(), 'end-users:manage-sessions', 'End the sessions of end users', 'Sign end users out of one or all applications')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."is_system" AND r."key" IN ('owner', 'admin', 'security-admin')
  AND p."key" IN ('audit-logs:read', 'audit-logs:export', 'security-alerts:read', 'security-alerts:manage', 'end-users:manage-sessions')
ON CONFLICT DO NOTHING;
