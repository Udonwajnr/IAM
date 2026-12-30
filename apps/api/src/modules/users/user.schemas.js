import { z } from 'zod';
import { text, timestamp } from '../../lib/schemas.js';

export const updateCurrentUserBody = z.strictObject({ name: text({ max: 200 }).nullable() });

export const currentUserResponse = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  isEmailVerified: z.boolean(),
  name: z.string().nullable(),
  identities: z.array(
    z.strictObject({
      id: z.uuid(),
      provider: z.string(),
      accountName: z.string().nullable().describe('The name of the account at the provider.'),
      lastUsedAt: timestamp.nullable(),
    }),
  ),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const toCurrentUserResponse = (user) => ({
  id: user.id,
  email: user.email,
  isEmailVerified: user.emailVerifiedAt !== null,
  name: user.name,
  identities: user.identities.map(({ id, provider, providerIdentifier, lastUsedAt }) => ({
    id,
    provider,
    accountName: providerIdentifier,
    lastUsedAt,
  })),
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});
