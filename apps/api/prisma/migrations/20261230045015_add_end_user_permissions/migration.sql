INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'members:read-account', 'View member accounts', 'View how members sign in and their active sessions'),
  (gen_random_uuid(), 'end-users:read', 'View end users', 'View the people who use the organization''s applications'),
  (gen_random_uuid(), 'end-users:create', 'Create end users', 'Add end users'),
  (gen_random_uuid(), 'end-users:update', 'Update end users', 'Change the profile and metadata of end users'),
  (gen_random_uuid(), 'end-users:suspend', 'Suspend end users', 'Suspend and reactivate end users'),
  (gen_random_uuid(), 'end-users:delete', 'Delete end users', 'Delete end users'),
  (gen_random_uuid(), 'end-users:manage-identities', 'Manage end-user identities', 'Add and remove the ways an end user can sign in');

-- Organizations that already exist need them too. New ones get them from
-- SYSTEM_ROLES in the code. Viewers get none: this is customers' personal data.
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r CROSS JOIN "permissions" p
WHERE r."is_system" AND r."key" IN ('owner', 'admin')
  AND (p."key" = 'members:read-account' OR p."key" LIKE 'end-users:%')
ON CONFLICT DO NOTHING;
