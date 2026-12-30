import { requireScope } from '../sessions/session-records.js';

const factorSelect = {
  id: true,
  type: true,
  status: true,
  createdAt: true,
  verifiedAt: true,
  lastUsedAt: true,
};

/**
 * Factors, recovery codes and challenges of one identity domain. Each domain
 * passes its own tables, so neither can reach the records of the other.
 *
 * `owner` is always part of the query: `{ userId }`, or
 * `{ organizationId, endUserId }`.
 */
function createMfaRecords({ factors, recoveryCodes, challenges, lockFactor, lockChallenge }) {
  const findOne = async (owner, status) => {
    const [factor] = await factors.findMany({ where: { ...requireScope(owner), status }, take: 1 });
    return factor ?? null;
  };

  return {
    /** Without the secret. For showing to their owner. */
    list: (owner) =>
      factors.findMany({
        where: { ...requireScope(owner), status: 'ACTIVE' },
        select: factorSelect,
        orderBy: { id: 'asc' },
      }),
    hasActive: async (owner) =>
      (await factors.count({ where: { ...requireScope(owner), status: 'ACTIVE' } })) > 0,

    /** The factor with its encrypted secret, locked until the transaction ends. */
    async lockByStatus(owner, status) {
      const found = await findOne(owner, status);
      if (!found) return null;
      await lockFactor(found.id);
      // It may have been used or disabled while this waited.
      return factors.findUnique({ where: { id: found.id, ...requireScope(owner), status } });
    },

    /** Starting again replaces what was not finished. */
    async createPending({ owner, id, secretEncrypted }) {
      await factors.deleteMany({ where: { ...requireScope(owner), status: 'PENDING' } });
      return factors.create({ data: { ...owner, id, secretEncrypted }, select: factorSelect });
    },
    activate: ({ id, step, now }) =>
      factors.update({
        where: { id, status: 'PENDING' },
        data: {
          status: 'ACTIVE',
          verifiedAt: now,
          lastUsedStep: step,
          lastUsedAt: now,
          failedAttempts: 0,
          lockedUntil: null,
        },
        select: factorSelect,
      }),
    recordFailure: ({ id, failedAttempts, lockedUntil }) =>
      factors.update({
        where: { id },
        data: { failedAttempts, lockedUntil },
        select: { id: true },
      }),
    /** `step` is undefined when a recovery code was used instead. */
    recordSuccess: ({ id, step, now }) =>
      factors.update({
        where: { id },
        data: { lastUsedStep: step, lastUsedAt: now, failedAttempts: 0, lockedUntil: null },
        select: { id: true },
      }),
    /** Before a new factor takes its place. Returns whether there was one. */
    async disableActive(owner, now) {
      const { count } = await factors.updateMany({
        where: { ...requireScope(owner), status: 'ACTIVE' },
        data: { status: 'DISABLED', secretEncrypted: null, disabledAt: now },
      });
      return count > 0;
    },
    /** Removes the secret and all recovery codes. Returns how many factors it ended. */
    async disableAll(owner, now) {
      const scope = requireScope(owner);
      await factors.deleteMany({ where: { ...scope, status: 'PENDING' } });
      const { count } = await factors.updateMany({
        where: { ...scope, status: 'ACTIVE' },
        data: { status: 'DISABLED', secretEncrypted: null, disabledAt: now },
      });
      await recoveryCodes.deleteMany({ where: scope });
      return count;
    },

    /** Makes every earlier code worthless, used or not. */
    async replaceRecoveryCodes(owner, codeHashes) {
      await recoveryCodes.deleteMany({ where: requireScope(owner) });
      await recoveryCodes.createMany({
        data: codeHashes.map((codeHash) => ({ ...owner, codeHash })),
      });
    },
    /** The condition lets only one of several requests succeed. */
    async useRecoveryCode({ owner, codeHash, now }) {
      const { count } = await recoveryCodes.updateMany({
        where: { ...requireScope({ ...owner, codeHash }), usedAt: null },
        data: { usedAt: now },
      });
      return count === 1;
    },
    countRecoveryCodes: (owner) =>
      recoveryCodes.count({ where: { ...requireScope(owner), usedAt: null } }),

    createChallenge: (data) => challenges.create({ data, select: { id: true, expiresAt: true } }),
    /** `scope` says where it may be used. Elsewhere it is unknown. */
    findChallenge: ({ key, scope }) =>
      challenges.findUnique({ where: { ...requireScope(key), ...requireScope(scope) } }),
    async lockChallenge(id) {
      await lockChallenge(id);
      return challenges.findUnique({ where: { id } });
    },
    recordChallengeFailure: (id) =>
      challenges.update({
        where: { id },
        data: { failedAttempts: { increment: 1 } },
        select: { id: true },
      }),
    async consumeChallenge({ id, now }) {
      const { count } = await challenges.updateMany({
        where: { id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      return count === 1;
    },
    /** Encrypted secrets of everyone, to encrypt them again. */
    findSecrets: ({ after, limit }) =>
      factors.findMany({
        where: { id: { gt: after }, secretEncrypted: { not: null } },
        orderBy: { id: 'asc' },
        take: limit,
      }),
    async replaceSecret({ id, from, to }) {
      const { count } = await factors.updateMany({
        where: { id, secretEncrypted: from },
        data: { secretEncrypted: to },
      });
      return count === 1;
    },
  };
}

export const createUserMfaRepository = (client) =>
  createMfaRecords({
    factors: client.userMfaFactor,
    recoveryCodes: client.userRecoveryCode,
    challenges: client.userMfaChallenge,
    lockFactor: (id) =>
      client.$queryRaw`SELECT id FROM user_mfa_factors WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
    lockChallenge: (id) =>
      client.$queryRaw`SELECT id FROM user_mfa_challenges WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
  });

export const createEndUserMfaRepository = (client) =>
  createMfaRecords({
    factors: client.endUserMfaFactor,
    recoveryCodes: client.endUserRecoveryCode,
    challenges: client.endUserMfaChallenge,
    lockFactor: (id) =>
      client.$queryRaw`SELECT id FROM end_user_mfa_factors WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
    lockChallenge: (id) =>
      client.$queryRaw`SELECT id FROM end_user_mfa_challenges WHERE id = ${id}::uuid FOR NO KEY UPDATE`,
  });
