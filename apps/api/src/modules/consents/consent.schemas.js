import { z } from 'zod';
import { pageOf, timestamp } from '../../lib/schemas.js';
import { endUserParams } from '../end-users/end-user.schemas.js';

export const consentParams = endUserParams.extend({ consentId: z.uuid() });

export const consentResponse = z.strictObject({
  id: z.uuid(),
  application: z.strictObject({ id: z.uuid(), name: z.string() }),
  scopes: z.array(z.strictObject({ key: z.string(), description: z.string() })),
  grantedAt: timestamp.describe('When the end user last approved something.'),
  revokedAt: timestamp.nullable(),
});

export const consentPageResponse = pageOf(consentResponse);

export const toConsentResponse = ({ id, application, scopes, grantedAt, revokedAt }) => ({
  id,
  application: { id: application.id, name: application.name },
  scopes: scopes.map(({ key, description }) => ({ key, description })),
  grantedAt,
  revokedAt,
});
