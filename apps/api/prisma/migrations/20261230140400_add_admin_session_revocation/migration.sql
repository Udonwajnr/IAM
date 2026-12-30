-- For sessions that an administrator ended, not their owner.
ALTER TYPE "session_revocation_reason" ADD VALUE 'REVOKED_BY_ADMINISTRATOR';
