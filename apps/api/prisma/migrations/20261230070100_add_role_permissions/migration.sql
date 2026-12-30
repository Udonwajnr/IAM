-- Permissions for managing roles, and two more system roles. Safe to run again:
-- it only adds what is missing, and touches no role that a customer made.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'roles:read', 'View roles', 'View roles and the permissions they can have'),
  (gen_random_uuid(), 'roles:create', 'Create roles', 'Create roles for members'),
  (gen_random_uuid(), 'roles:update', 'Update roles', 'Change roles and their permissions'),
  (gen_random_uuid(), 'roles:delete', 'Delete roles', 'Delete roles that nobody has'),
  (gen_random_uuid(), 'application-roles:read', 'View application roles', 'View the roles and permissions of applications'),
  (gen_random_uuid(), 'application-roles:create', 'Create application roles', 'Create roles for the end users of an application'),
  (gen_random_uuid(), 'application-roles:update', 'Update application roles', 'Change application roles and their permissions'),
  (gen_random_uuid(), 'application-roles:delete', 'Delete application roles', 'Delete application roles, also when end users have them'),
  (gen_random_uuid(), 'application-permissions:manage', 'Manage application permissions', 'Define the permissions that an application understands'),
  (gen_random_uuid(), 'end-users:manage-roles', 'Manage end-user roles', 'Give application roles to end users and take them away')
ON CONFLICT ("key") DO NOTHING;

-- Descriptions that are no longer right.
UPDATE "permissions" SET "description" = 'View the organization' WHERE "key" = 'organizations:read';
UPDATE "permissions" SET "description" = 'View how members sign in' WHERE "key" = 'members:read-account';

-- New organizations get their roles from SYSTEM_ROLES in the code. These
-- statements bring existing ones to the same state.
INSERT INTO "roles" ("id", "organization_id", "key", "name", "description", "is_system", "updated_at")
SELECT gen_random_uuid(), o."id", r."key", r."name", r."description", true, now()
FROM "organizations" o CROSS JOIN (VALUES
  ('developer', 'Developer', 'Defines the roles and permissions of applications'),
  ('security-admin', 'Security administrator', 'Manages members, roles and the access of end users')
) AS r ("key", "name", "description")
ON CONFLICT ("organization_id", "key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM (VALUES
  ('owner', ARRAY['roles:read', 'roles:create', 'roles:update', 'roles:delete',
    'application-roles:read', 'application-roles:create', 'application-roles:update',
    'application-roles:delete', 'application-permissions:manage', 'end-users:manage-roles']),
  ('admin', ARRAY['roles:read', 'roles:create', 'roles:update', 'roles:delete',
    'application-roles:read', 'application-roles:create', 'application-roles:update',
    'application-roles:delete', 'application-permissions:manage', 'end-users:manage-roles']),
  ('viewer', ARRAY['roles:read']),
  ('developer', ARRAY['organizations:read', 'members:read', 'roles:read',
    'application-roles:read', 'application-roles:create', 'application-roles:update',
    'application-roles:delete', 'application-permissions:manage']),
  ('security-admin', ARRAY['organizations:read', 'members:read', 'members:read-account',
    'members:update', 'members:remove', 'invitations:read', 'invitations:revoke',
    'roles:read', 'roles:create', 'roles:update', 'roles:delete', 'application-roles:read',
    'end-users:read', 'end-users:suspend', 'end-users:manage-roles'])
) AS g ("role_key", "permission_keys")
JOIN "roles" r ON r."key" = g."role_key" AND r."is_system"
JOIN "permissions" p ON p."key" = ANY (g."permission_keys")
ON CONFLICT DO NOTHING;
