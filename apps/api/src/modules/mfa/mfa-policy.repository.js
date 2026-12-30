const ORGANIZATION_DEFAULTS = {
  memberRequirement: 'OPTIONAL',
  memberGraceEndsAt: null,
  endUserRequirement: 'OPTIONAL',
  endUserGraceEndsAt: null,
  updatedAt: null,
};
const APPLICATION_DEFAULTS = {
  endUserRequirement: 'OPTIONAL',
  endUserGraceEndsAt: null,
  updatedAt: null,
};
const selectOf = (defaults) => Object.fromEntries(Object.keys(defaults).map((key) => [key, true]));
const organizationSelect = selectOf(ORGANIZATION_DEFAULTS);
const applicationSelect = selectOf(APPLICATION_DEFAULTS);

/** Permissions that only show something. Every other one makes an administrator. */
const READS = /:read(-|$)/;
const isAdministrator = ({ roles }) =>
  roles.some(({ role }) => role.permissions.some(({ permission }) => !READS.test(permission.key)));
const withPermissions = {
  roles: {
    select: {
      role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
    },
  },
};

export const isInForce = (requirement, graceEndsAt, now) =>
  requirement !== 'OPTIONAL' && (graceEndsAt === null || graceEndsAt <= now);

/**
 * What several policies for the same end users amount to. One that requires it
 * is enough, and the earliest date counts.
 */
export function combineEndUserRules(policies) {
  const requiring = policies.filter(({ endUserRequirement }) => endUserRequirement === 'REQUIRED');
  if (requiring.length === 0) return { endUserRequirement: 'OPTIONAL', endUserGraceEndsAt: null };
  const dates = requiring.map(({ endUserGraceEndsAt }) => endUserGraceEndsAt);
  return {
    endUserRequirement: 'REQUIRED',
    endUserGraceEndsAt: dates.includes(null)
      ? null
      : new Date(Math.min(...dates.map((date) => date.getTime()))),
  };
}

/** Who needs a second factor. The strictest rule that applies wins. */
export function createMfaPolicyRepository(client) {
  const findForOrganization = async ({ organizationId }) =>
    (await client.organizationMfaPolicy.findUnique({
      where: { organizationId },
      select: organizationSelect,
    })) ?? ORGANIZATION_DEFAULTS;
  const findForApplication = async ({ organizationId, applicationId }) =>
    (await client.applicationMfaPolicy.findUnique({
      where: { organizationId_applicationId: { organizationId, applicationId } },
      select: applicationSelect,
    })) ?? APPLICATION_DEFAULTS;

  return {
    findForOrganization,
    findForApplication,

    saveForOrganization: ({ organizationId, changes }) =>
      client.organizationMfaPolicy.upsert({
        where: { organizationId },
        create: { organizationId, ...changes },
        update: changes,
        select: organizationSelect,
      }),
    saveForApplication: ({ organizationId, applicationId, changes }) =>
      client.applicationMfaPolicy.upsert({
        where: { organizationId_applicationId: { organizationId, applicationId } },
        create: { organizationId, applicationId, ...changes },
        update: changes,
        select: applicationSelect,
      }),

    /** An application can add a requirement, and never takes one away. */
    async isRequiredForEndUser({ organizationId, applicationId, now = new Date() }) {
      const { endUserRequirement, endUserGraceEndsAt } = combineEndUserRules(
        await Promise.all([
          findForOrganization({ organizationId }),
          findForApplication({ organizationId, applicationId }),
        ]),
      );
      return isInForce(endUserRequirement, endUserGraceEndsAt, now);
    },

    /**
     * Whether any organization that a user can act in requires it. A session is
     * for all of them, so one is enough.
     */
    async isRequiredForUser({ userId, now = new Date() }) {
      if (!userId) throw new TypeError('A user is required');
      const memberships = await client.membership.findMany({
        where: {
          userId,
          status: 'ACTIVE',
          organization: {
            status: 'ACTIVE',
            deletedAt: null,
            mfaPolicy: { memberRequirement: { not: 'OPTIONAL' } },
          },
        },
        select: {
          organization: { select: { mfaPolicy: { select: organizationSelect } } },
          ...withPermissions,
        },
      });
      return memberships.some(({ organization: { mfaPolicy }, roles }) => {
        const { memberRequirement, memberGraceEndsAt } = mfaPolicy;
        if (!isInForce(memberRequirement, memberGraceEndsAt, now)) return false;
        return memberRequirement === 'EVERYONE' || isAdministrator({ roles });
      });
    },

    /** Members of one organization who must have it now, by its own policy. */
    async findRequiredUserIds({ organizationId, now }) {
      const { memberRequirement, memberGraceEndsAt } = await findForOrganization({
        organizationId,
      });
      if (!isInForce(memberRequirement, memberGraceEndsAt, now)) return [];
      const memberships = await client.membership.findMany({
        where: { organizationId, status: 'ACTIVE' },
        select: { userId: true, ...withPermissions },
      });
      return memberships
        .filter((membership) => memberRequirement === 'EVERYONE' || isAdministrator(membership))
        .map(({ userId }) => userId);
    },
  };
}
