import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { parseSecretKey } from '../../../src/config/secret-keys.js';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { createSecretBox } from '../../../src/lib/secret-box.js';
import { endUserMfa, userMfa } from '../../../src/modules/mfa/mfa-domains.js';
import {
  createSecretKinds,
  reencryptSecrets,
} from '../../../src/modules/secrets/reencrypt-secrets.js';
import { createFixtures } from '../support/fixtures.js';
import { getTestDatabaseUrl } from '../support/test-database.js';
import {
  expectCheckViolation,
  expectForeignKeyViolation,
  expectUniqueViolation,
} from '../support/violations.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;
const create = createFixtures(db);
afterAll(() => database.close());

const newKey = () => parseSecretKey(randomBytes(32).toString('base64'));
const box = createSecretBox({ key: newKey() });
const digest = () => createHash('sha256').update(randomUUID()).digest('hex');
const inAnHour = () => new Date(Date.now() + 3_600_000);
const now = () => new Date();

const kinds = [
  {
    name: 'user',
    table: 'user',
    domain: userMfa,
    factors: db.userMfaFactor,
    codes: db.userRecoveryCode,
    challenges: db.userMfaChallenge,
    async setUp() {
      const { id: userId } = await create.user();
      return { owner: { userId }, challengeFields: {} };
    },
  },
  {
    name: 'end user',
    table: 'end_user',
    domain: endUserMfa,
    factors: db.endUserMfaFactor,
    codes: db.endUserRecoveryCode,
    challenges: db.endUserMfaChallenge,
    async setUp() {
      const { organization, application, endUser } = await create.tenant();
      return {
        owner: { organizationId: organization.id, endUserId: endUser.id },
        challengeFields: { applicationId: application.id, sessionType: 'DIRECT' },
      };
    },
  },
];

describe.each(kinds)('the second factor of an $name', (kind) => {
  const { table, domain, factors, codes, challenges, setUp } = kind;
  const secretFor = (owner, id = randomUUID(), secretBox = box) => ({
    id,
    secretEncrypted: secretBox.encrypt('SECRET', domain.secretContextOf({ ...owner, id })),
  });
  const pending = (owner, fields) =>
    factors.create({ data: { ...owner, ...secretFor(owner), ...fields } });
  const active = (owner, fields) =>
    pending(owner, { status: 'ACTIVE', verifiedAt: now(), lastUsedStep: 1n, ...fields });

  it('is one that works, and one that is being set up', async () => {
    const { owner } = await setUp();
    await active(owner);
    await pending(owner);
    await expectUniqueViolation(active(owner), `${table}_mfa_factors_active_idx`);
    await expectUniqueViolation(pending(owner), `${table}_mfa_factors_pending_idx`);
    const disabled = { status: 'DISABLED', secretEncrypted: null, disabledAt: now() };
    await pending(owner, disabled);
    await pending(owner, disabled);
  });

  it.each([
    ['works without being verified', { status: 'ACTIVE', lastUsedStep: 1n }],
    ['works without its last step', { status: 'ACTIVE', verifiedAt: now() }],
    ['works without a secret', { status: 'ACTIVE', verifiedAt: now(), secretEncrypted: null }],
    ['is disabled and keeps its secret', { status: 'DISABLED', disabledAt: now() }],
    ['is pending and verified', { verifiedAt: now() }],
  ])('never %s', async (_name, fields) => {
    const { owner } = await setUp();
    await expectCheckViolation(pending(owner, fields), `${table}_mfa_factors_status_check`);
  });

  it('is never stored in a readable form', async () => {
    const { owner } = await setUp();
    await expectCheckViolation(
      pending(owner, { secretEncrypted: 'GEZDGNBVGY3TQOJQ' }),
      `${table}_mfa_factors_secret_check`,
    );
    await expectCheckViolation(
      codes.create({ data: { ...owner, codeHash: 'k3f9-0xtm-7q2d-w8ha' } }),
      `${table}_recovery_codes_code_hash_check`,
    );
  });

  it('has challenges that belong to one step of signing in, or to a session', async () => {
    const { owner, challengeFields } = await setUp();
    const challenge = (fields) =>
      challenges.create({
        data: {
          ...owner,
          ...challengeFields,
          tokenHash: digest(),
          purpose: 'SIGN_IN',
          authenticatedAt: now(),
          authenticationMethods: ['pwd'],
          expiresAt: inAnHour(),
          ...fields,
        },
      });
    await challenge();
    const violations = [
      [{ purpose: 'STEP_UP' }, 'purpose'],
      [{ authenticatedAt: null }, 'purpose'],
      [{ tokenHash: 'ihub_mfa_readable' }, 'token_hash'],
      [{ expiresAt: new Date(0) }, 'expiry'],
      [{ failedAttempts: -1 }, 'failed_attempts'],
    ];
    for (const [fields, rule] of violations) {
      await expectCheckViolation(challenge(fields), `${table}_mfa_challenges_${rule}_check`);
    }
  });

  it('can be encrypted with a new key, and stays tied to its owner', async () => {
    const [oldKey, key] = [newKey(), newKey()];
    const { owner } = await setUp();
    const old = secretFor(owner, randomUUID(), createSecretBox({ key: oldKey }));
    await active(owner, old);
    // One that nobody can read is counted, and left as it is.
    const lost = secretFor(owner, randomUUID(), createSecretBox({ key: newKey() }));
    await pending(owner, lost);

    // Only the secrets of this test, because others run at the same time.
    const ids = [old.id, lost.id];
    const ownKinds = createSecretKinds(db).map(({ repository, ...rest }) => ({
      ...rest,
      repository: {
        ...repository,
        findSecrets: async (page) =>
          (await repository.findSecrets({ ...page, limit: 10_000 })).filter(({ id }) =>
            ids.includes(id),
          ),
      },
    }));
    const both = createSecretBox({ key, previousKeys: [oldKey] });
    const run = () => reencryptSecrets({ kinds: ownKinds, secretBox: both });
    expect(await run()).toEqual({ reencrypted: 1, unreadable: 1 });
    expect(await run()).toEqual({ reencrypted: 0, unreadable: 1 });

    const { secretEncrypted } = await factors.findUnique({ where: { id: old.id } });
    const onlyNew = createSecretBox({ key });
    const contextOf = (fields) => domain.secretContextOf({ ...owner, id: old.id, ...fields });
    expect(onlyNew.decrypt(secretEncrypted, contextOf())).toBe('SECRET');
    for (const other of [{ id: lost.id }, { [Object.keys(owner).at(-1)]: randomUUID() }]) {
      expect(() => onlyNew.decrypt(secretEncrypted, contextOf(other))).toThrow();
    }
    expect((await factors.findUnique({ where: { id: lost.id } })).secretEncrypted).toBe(
      lost.secretEncrypted,
    );
  });
});

describe('tenants', () => {
  it('cannot hold the factor, code or challenge of an end user of another one', async () => {
    const [mine, other] = [await kinds[1].setUp(), await kinds[1].setUp()];
    const owner = { organizationId: mine.owner.organizationId, endUserId: other.owner.endUserId };
    const id = randomUUID();
    const secretEncrypted = box.encrypt('SECRET', 'any');
    await expectForeignKeyViolation(
      db.endUserMfaFactor.create({ data: { ...owner, id, secretEncrypted } }),
      'end_user_mfa_factors_organization_id_end_user_id_fkey',
    );
    await expectForeignKeyViolation(
      db.endUserRecoveryCode.create({ data: { ...owner, codeHash: digest() } }),
      'end_user_recovery_codes_organization_id_end_user_id_fkey',
    );
    const challenge = {
      tokenHash: digest(),
      purpose: 'SIGN_IN',
      authenticatedAt: now(),
      expiresAt: inAnHour(),
    };
    await expectForeignKeyViolation(
      db.endUserMfaChallenge.create({ data: { ...challenge, ...owner, ...mine.challengeFields } }),
      'end_user_mfa_challenges_organization_id_end_user_id_fkey',
    );
    await expectForeignKeyViolation(
      db.endUserMfaChallenge.create({
        data: { ...challenge, ...mine.owner, ...other.challengeFields },
      }),
      'end_user_mfa_challenges_organization_id_application_id_fkey',
    );
  });

  it('cannot have a policy for the application of another one', async () => {
    const [mine, other] = [await kinds[1].setUp(), await kinds[1].setUp()];
    await expectForeignKeyViolation(
      db.applicationMfaPolicy.create({
        data: {
          organizationId: mine.owner.organizationId,
          applicationId: other.challengeFields.applicationId,
        },
      }),
      'application_mfa_policies_organization_id_application_id_fkey',
    );
  });
});

it('keeps no grace period for something that is optional', async () => {
  const { owner, challengeFields } = await kinds[1].setUp();
  const { organizationId } = owner;
  const { applicationId } = challengeFields;
  const date = inAnHour();
  for (const fields of [{ memberGraceEndsAt: date }, { endUserGraceEndsAt: date }]) {
    await expectCheckViolation(
      db.organizationMfaPolicy.create({ data: { organizationId, ...fields } }),
      'organization_mfa_policies_grace_check',
    );
  }
  await expectCheckViolation(
    db.applicationMfaPolicy.create({
      data: { organizationId, applicationId, endUserGraceEndsAt: date },
    }),
    'application_mfa_policies_grace_check',
  );
});

it('records an external second factor only for a session from a provider', async () => {
  const { owner, challengeFields } = await kinds[1].setUp();
  const session = (fields) =>
    create.endUserSession({ ...owner, applicationId: challengeFields.applicationId, ...fields });
  const rule = 'end_user_sessions_mfa_check';
  const mfaVerifiedAt = now();
  await expectCheckViolation(session({ mfaVerifiedAt, mfaSource: 'IDENTITY_PROVIDER' }), rule);
  await expectCheckViolation(session({ mfaVerifiedAt }), rule);
  await expectCheckViolation(session({ mfaSource: 'IDENTITYHUB' }), rule);
});
