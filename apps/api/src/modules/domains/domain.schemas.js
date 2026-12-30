import { domainToASCII } from 'node:url';
import { z } from 'zod';
import { pageOf, timestamp } from '../../lib/schemas.js';
import { organizationParams } from '../organizations/organization.schemas.js';

/** Host names with a dot. The last label has a letter, unlike an IP address. */
const DOMAIN =
  /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** The one spelling of a domain: ASCII, lowercase, without a final dot. */
const domainInput = z
  .string()
  .max(253)
  .transform((value) => domainToASCII(value.trim().replace(/\.$/, '')))
  .pipe(z.string().regex(DOMAIN, 'Must be a domain such as example.com'))
  .describe('Without subdomains: each of those is added by itself.');

export const domainParams = organizationParams.extend({ domainId: z.uuid() });
export const createDomainBody = z.strictObject({ domain: domainInput });
export const updateDomainBody = z.strictObject({
  ssoConnectionId: z
    .uuid()
    .nullable()
    .describe('Where people with an address in this domain sign in. Null for the default.'),
});

const RECORD_NAME = '_identityhub-challenge';
const RECORD_PREFIX = 'identityhub-domain-verification=';

/** What has to be published to show that a domain is one's own. */
export const verificationRecordOf = ({ domain, verificationToken }) => ({
  type: 'TXT',
  name: `${RECORD_NAME}.${domain}`,
  value: `${RECORD_PREFIX}${verificationToken}`,
});

export const domainResponse = z.strictObject({
  id: z.uuid(),
  domain: z.string(),
  status: z.enum(['PENDING', 'VERIFIED']),
  verifiedAt: timestamp.nullable(),
  verificationRecord: z
    .strictObject({ type: z.literal('TXT'), name: z.string(), value: z.string() })
    .describe('Publish this in the DNS, then verify the domain.'),
  ssoConnectionId: z.uuid().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export const domainPageResponse = pageOf(domainResponse);

export const toDomainResponse = (domain) => ({
  id: domain.id,
  domain: domain.domain,
  status: domain.verifiedAt ? 'VERIFIED' : 'PENDING',
  verifiedAt: domain.verifiedAt,
  verificationRecord: verificationRecordOf(domain),
  ssoConnectionId: domain.ssoConnectionId,
  createdAt: domain.createdAt,
  updatedAt: domain.updatedAt,
});
