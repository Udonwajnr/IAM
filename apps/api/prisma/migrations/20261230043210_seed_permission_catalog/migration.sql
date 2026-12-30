-- The permissions that exist so far. They are reference data the code depends
-- on, so they ship as a migration and every environment has them. Later phases
-- add their own, and grant them to existing system roles in the same migration.
INSERT INTO "permissions" ("id", "key", "name", "description") VALUES
  (gen_random_uuid(), 'organizations:read', 'View organization', 'View the organization and its roles'),
  (gen_random_uuid(), 'organizations:update', 'Update organization', 'Change the name, slug and metadata'),
  (gen_random_uuid(), 'organizations:deactivate', 'Deactivate organization', 'Deactivate the whole organization'),
  (gen_random_uuid(), 'members:read', 'View members', 'View members and their roles'),
  (gen_random_uuid(), 'members:update', 'Update members', 'Suspend or reactivate members and change their roles'),
  (gen_random_uuid(), 'members:remove', 'Remove members', 'Remove members from the organization'),
  (gen_random_uuid(), 'invitations:read', 'View invitations', 'View invitations'),
  (gen_random_uuid(), 'invitations:create', 'Invite members', 'Send and resend invitations'),
  (gen_random_uuid(), 'invitations:revoke', 'Revoke invitations', 'Revoke pending invitations');
