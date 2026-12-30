-- Prisma creates list columns as nullable even though the schema has no way to
-- make them optional. An empty list is the only representation of "none".
ALTER TABLE "applications" ALTER COLUMN "redirect_uris" SET NOT NULL;
ALTER TABLE "oauth_authorization_codes" ALTER COLUMN "scopes" SET NOT NULL;
