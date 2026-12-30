-- Disabling an application ends the sessions in it.
ALTER TYPE "session_revocation_reason" ADD VALUE 'APPLICATION_DISABLED' AFTER 'ORGANIZATION_DEACTIVATED';
