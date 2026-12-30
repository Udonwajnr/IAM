import { createHmac } from 'node:crypto';

/**
 * What a client knows an end user by: `sub` in every token, at the UserInfo
 * endpoint and in introspection (OpenID Connect Core section 8).
 *
 * - Public: the ID of the end user. The same for all applications of the
 *   organization, and different in every other organization, because an end user
 *   belongs to exactly one.
 * - Pairwise: a keyed digest of that ID. Clients in different sectors cannot
 *   tell that they have the same person, and nobody can compute it without the
 *   secret of the sector.
 *
 * Both depend only on values that never change. Keep it that way: a client that
 * sees another `sub` takes the person for someone else.
 *
 * @param client From `applications.findClient`.
 */
export function getSubject({ subjectSector }, endUserId) {
  if (!subjectSector) return endUserId;
  return createHmac('sha256', subjectSector.secret).update(endUserId).digest('base64url');
}

/** The settings behind it, for members and for the audit log. */
export const describeSubject = ({ subjectSector }) => ({
  subjectType: subjectSector ? 'PAIRWISE' : 'PUBLIC',
  sectorIdentifier: subjectSector?.identifier ?? null,
});
