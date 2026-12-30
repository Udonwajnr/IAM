import { z } from 'zod';
import { paginationQuery } from '../../lib/pagination.js';
import { metadataInput, pageOf, text, timestamp } from '../../lib/schemas.js';
import { permissionsOf } from '../authorization/access.js';
import {
  membershipSummaryResponse,
  toMembershipSummary,
} from '../memberships/membership.schemas.js';

const nameInput = text({ max: 200 });

const slugInput = z
  .string()
  .max(63)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Must contain only lowercase letters and digits, separated by single hyphens',
  );

export const organizationParams = z.strictObject({ organizationId: z.uuid() });

export const listQuery = z.strictObject(paginationQuery);

export const createOrganizationBody = z.strictObject({
  name: nameInput,
  slug: slugInput.optional(),
  metadata: metadataInput.default({}),
});

export const updateOrganizationBody = z
  .strictObject({
    name: nameInput.optional(),
    slug: slugInput.optional(),
    metadata: metadataInput.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

export const organizationResponse = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: timestamp,
  updatedAt: timestamp,
  membership: membershipSummaryResponse.extend({
    permissions: z
      .array(z.string())
      .describe('What the roles allow. Policies can still refuse something on one resource.'),
  }),
});

export const organizationPageResponse = pageOf(organizationResponse);

/** An organization as seen by one of its members. */
export const toOrganizationResponse = ({ organization, membership }) => ({
  id: organization.id,
  name: organization.name,
  slug: organization.slug,
  status: organization.status,
  metadata: organization.metadata,
  createdAt: organization.createdAt,
  updatedAt: organization.updatedAt,
  membership: {
    ...toMembershipSummary(membership),
    permissions: [...permissionsOf(membership.roles)].sort(),
  },
});
