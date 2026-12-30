import { randomUUID } from 'node:crypto';
import {
  invitationPageResponse,
  invitationResponse,
  sentInvitationResponse,
} from '../../../src/modules/invitations/invitation.schemas.js';
import {
  developmentDelivery,
  unavailableDelivery,
} from '../../../src/modules/invitations/invitation-delivery.js';
import { organizationResponse } from '../../../src/modules/organizations/organization.schemas.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { createTestApi, statusesOf } from '../support/test-api.js';

let api;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

const uniqueEmail = () => `${randomUUID()}@example.com`;
const createInvitee = (email, overrides) =>
  api.create.user({ email, normalizedEmail: email, emailVerifiedAt: new Date(), ...overrides });
const accept = (user, token) => api.as(user).post(`/invitations/${token}/accept`);
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);

/** An organization with one pending invitation, and the account it is for. */
async function setUp({ roleKey = 'viewer' } = {}) {
  const organization = await api.createOrganization();
  const email = uniqueEmail();
  const res = await api.as(organization.owner).post(`${organization.path}/invitations`, {
    email,
    roleIds: [organization.roleIds[roleKey]],
  });
  return {
    ...organization,
    email,
    invitation: res.body,
    invitationPath: `${organization.path}/invitations/${res.body.id}`,
    token: api.outbox.lastTokenFor(email),
    invitee: await createInvitee(email),
  };
}

const expire = (id) =>
  api.db.invitation.update({
    where: { id },
    data: { createdAt: minutesAgo(20), expiresAt: minutesAgo(10) },
  });

/** Makes the last delivery old enough to send again. */
const passCooldown = (id) =>
  api.db.invitation.update({ where: { id }, data: { lastSentAt: minutesAgo(2) } });

describe('creating an invitation', () => {
  it('sends a link, stores only the hash, and returns neither', async () => {
    const { id, path, owner, roleIds } = await api.createOrganization();
    const email = uniqueEmail();
    const res = await api
      .as(owner)
      .post(`${path}/invitations`, { email: ` ${email.toUpperCase()} `, roleIds: [roleIds.admin] });

    expect(res.status).toBe(201);
    sentInvitationResponse.parse(res.body);
    expect(res.body).toMatchObject({
      email,
      status: 'PENDING',
      delivered: true,
      roles: [{ key: 'admin' }],
      invitedBy: { id: owner.id },
    });

    const token = api.outbox.lastTokenFor(email);
    const stored = await api.db.invitation.findUnique({ where: { id: res.body.id } });
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(res.text).not.toContain(token);
    expect(res.text).not.toContain(stored.tokenHash);

    const [event] = await api.auditEvents(id, 'invitation.created');
    expect(event).toMatchObject({ actorUserId: owner.id, resourceId: res.body.id });
    expect(JSON.stringify(event)).not.toContain(token);
    expect(JSON.stringify(event)).not.toContain(email);
  });

  it.each([
    ['an invalid email', { email: 'not-an-email' }],
    ['no roles', { roleIds: [] }],
    ['a role that is not a UUID', { roleIds: ['admin'] }],
    ['an unknown field', { invitedByUserId: randomUUID() }],
  ])('rejects %s', async (_case, overrides) => {
    const { path, owner, roleIds } = await api.createOrganization();
    const body = { email: uniqueEmail(), roleIds: [roleIds.viewer], ...overrides };
    const res = await api.as(owner).post(`${path}/invitations`, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects roles from another organization, and unknown roles', async () => {
    const [a, b] = await Promise.all([api.createOrganization(), api.createOrganization()]);
    for (const roleId of [b.roleIds.viewer, randomUUID()]) {
      const res = await api
        .as(a.owner)
        .post(`${a.path}/invitations`, { email: uniqueEmail(), roleIds: [roleId] });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_ROLES');
    }
  });

  it('does not let administrators invite owners', async () => {
    const { path, roleIds, addMember } = await api.createOrganization();
    const { user } = await addMember('admin');
    const invite = (roleId) =>
      api.as(user).post(`${path}/invitations`, { email: uniqueEmail(), roleIds: [roleId] });
    expect((await invite(roleIds.owner)).status).toBe(403);
    expect((await invite(roleIds.admin)).status).toBe(201);
  });

  it('refuses a second pending invitation, unless the first ran out', async () => {
    const { path, owner, roleIds, email, invitation, token, invitee } = await setUp();
    const body = { email, roleIds: [roleIds.viewer] };
    const duplicate = await api.as(owner).post(`${path}/invitations`, body);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('INVITATION_ALREADY_PENDING');

    await expire(invitation.id);
    expect((await api.as(owner).post(`${path}/invitations`, body)).status).toBe(201);
    expect((await accept(invitee, token)).status).toBe(409);
  });

  it('lets one of two concurrent invitations to an address succeed', async () => {
    const { path, owner, roleIds } = await api.createOrganization();
    const body = { email: uniqueEmail(), roleIds: [roleIds.viewer] };
    const responses = await Promise.all(
      [1, 2].map(() => api.as(owner).post(`${path}/invitations`, body)),
    );
    expect(statusesOf(responses)).toEqual([201, 409]);
  });

  it('refuses to invite an existing member, active or suspended', async () => {
    const { path, owner, roleIds, addMember } = await api.createOrganization();
    for (const status of ['ACTIVE', 'SUSPENDED']) {
      const { user } = await addMember('viewer', { status });
      const res = await api
        .as(owner)
        .post(`${path}/invitations`, { email: user.email, roleIds: [roleIds.viewer] });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ALREADY_A_MEMBER');
    }
  });

  it('keeps the invitation and says so when delivery fails', async () => {
    const { path, owner, roleIds } = await api.createOrganization();
    api.outbox.failNext = true;
    const res = await api
      .as(owner)
      .post(`${path}/invitations`, { email: uniqueEmail(), roleIds: [roleIds.viewer] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ delivered: false, status: 'PENDING' });
  });
});

describe('delivery settings', () => {
  it('refuses invitations when no delivery is configured', async () => {
    const other = await createTestApi({ delivery: unavailableDelivery });
    try {
      const { id, path, owner, roleIds } = await other.createOrganization();
      const res = await other
        .as(owner)
        .post(`${path}/invitations`, { email: uniqueEmail(), roleIds: [roleIds.viewer] });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('INVITATION_DELIVERY_UNAVAILABLE');
      expect(await other.db.invitation.count({ where: { organizationId: id } })).toBe(0);
    } finally {
      await other.close();
    }
  });

  it('returns the URL in development, with the token out of the path', async () => {
    const other = await createTestApi({ delivery: developmentDelivery });
    try {
      const { path, owner, roleIds } = await other.createOrganization();
      const res = await other
        .as(owner)
        .post(`${path}/invitations`, { email: uniqueEmail(), roleIds: [roleIds.viewer] });
      sentInvitationResponse.parse(res.body);
      expect(res.body.developmentUrl).toMatch(
        /^https:\/\/app\.example\.com\/invitations\/accept#token=[\w-]{43}$/,
      );
    } finally {
      await other.close();
    }
  });
});

describe('listing invitations', () => {
  it('pages newest first, filters by status, and exposes no tokens', async () => {
    const { path, owner, roleIds, invitation } = await setUp();
    const newer = await api
      .as(owner)
      .post(`${path}/invitations`, { email: uniqueEmail(), roleIds: [roleIds.viewer] });
    await expire(invitation.id);
    const list = (query) => api.as(owner).get(`${path}/invitations?${query}`);
    const idsOf = (res) => res.body.data.map(({ id }) => id);

    const first = await list('limit=1');
    const second = await list(`limit=1&cursor=${first.body.nextCursor}`);
    expect([...idsOf(first), ...idsOf(second)]).toEqual([newer.body.id, invitation.id]);
    expect(second.body.nextCursor).toBeNull();

    // Past its date, so reported as expired although nothing has updated it.
    const expired = await list('status=EXPIRED');
    expect(idsOf(expired)).toEqual([invitation.id]);
    expect(expired.body.data[0].status).toBe('EXPIRED');
    expect(idsOf(await list('status=PENDING'))).toEqual([newer.body.id]);

    invitationPageResponse.parse(first.body);
    expect(first.text).not.toMatch(/token/i);
  });
});

describe('accepting an invitation', () => {
  it('joins the existing account with the invited roles', async () => {
    const { id, path, email, invitation, token, invitee } = await setUp({ roleKey: 'admin' });
    const res = await accept(invitee, token);

    expect(res.status).toBe(200);
    organizationResponse.parse(res.body);
    expect(res.body).toMatchObject({
      id,
      membership: { status: 'ACTIVE', roles: [{ key: 'admin' }] },
    });
    expect((await api.as(invitee).get(path)).status).toBe(200);
    expect(await api.db.user.count({ where: { normalizedEmail: email } })).toBe(1);
    expect(await api.db.invitation.findUnique({ where: { id: invitation.id } })).toMatchObject({
      status: 'ACCEPTED',
      acceptedAt: expect.any(Date),
    });
    expect(await api.auditEvents(id, 'invitation.accepted')).toMatchObject([
      { actorUserId: invitee.id, resourceId: invitation.id },
    ]);
  });

  it('works only once', async () => {
    const { token, invitee } = await setUp();
    await accept(invitee, token);
    const res = await accept(invitee, token);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITATION_NOT_PENDING');
  });

  it.each([1, 2, 3])('succeeds once when accepted concurrently (%i)', async () => {
    const { id, token, invitee } = await setUp();
    const responses = await Promise.all([1, 2, 3, 4].map(() => accept(invitee, token)));
    expect(statusesOf(responses)).toEqual([200, 409, 409, 409]);
    expect(
      await api.db.membership.count({ where: { organizationId: id, userId: invitee.id } }),
    ).toBe(1);
    expect(await api.auditEvents(id, 'invitation.accepted')).toHaveLength(1);
  });

  it.each([1, 2, 3])('is either accepted or revoked, never both (%i)', async () => {
    const { id, owner, invitationPath, token, invitee } = await setUp();
    const [accepted, revoked] = await Promise.all([
      accept(invitee, token),
      api.as(owner).post(`${invitationPath}/revoke`),
    ]);
    expect(statusesOf([accepted, revoked])).toEqual([200, 409]);
    const joined = await api.db.membership.count({
      where: { organizationId: id, userId: invitee.id },
    });
    expect(joined).toBe(accepted.status === 200 ? 1 : 0);
  });

  it('rejects a user with a different email', async () => {
    const { token, id } = await setUp();
    const stranger = await createInvitee(uniqueEmail());
    const res = await accept(stranger, token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
    expect(await api.db.membership.count({ where: { organizationId: id } })).toBe(1);
  });

  it('rejects a user who has not verified the email', async () => {
    const { token, invitee } = await setUp();
    await api.db.user.update({ where: { id: invitee.id }, data: { emailVerifiedAt: null } });
    const res = await accept(invitee, token);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects an expired invitation', async () => {
    const { token, invitee, invitation } = await setUp();
    await expire(invitation.id);
    const res = await accept(invitee, token);
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('INVITATION_EXPIRED');
  });

  it('rejects unknown and malformed tokens', async () => {
    const { invitee, invitation } = await setUp();
    expect((await accept(invitee, 'A'.repeat(43))).status).toBe(404);
    expect((await accept(invitee, 'short')).status).toBe(400);
    const { tokenHash } = await api.db.invitation.findUnique({ where: { id: invitation.id } });
    expect((await accept(invitee, tokenHash)).status).toBe(400);
  });

  it('does not let a suspended member back in', async () => {
    const { id, token, invitee } = await setUp();
    await api.create.membership({ userId: invitee.id, organizationId: id, status: 'SUSPENDED' });
    const res = await accept(invitee, token);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_A_MEMBER');
    expect(await api.db.membership.findMany({ where: { userId: invitee.id } })).toMatchObject([
      { status: 'SUSPENDED' },
    ]);
  });
});

describe('revoking an invitation', () => {
  it('stops the link from working', async () => {
    const { id, owner, invitationPath, token, invitee } = await setUp();
    const res = await api.as(owner).post(`${invitationPath}/revoke`);
    expect(res.status).toBe(200);
    invitationResponse.parse(res.body);
    expect(res.body).toMatchObject({ status: 'REVOKED', revokedAt: expect.any(String) });
    expect((await accept(invitee, token)).status).toBe(409);
    expect((await api.as(owner).post(`${invitationPath}/revoke`)).status).toBe(409);
    expect(await api.auditEvents(id, 'invitation.revoked')).toHaveLength(1);
  });

  it('is refused after acceptance', async () => {
    const { owner, invitationPath, token, invitee } = await setUp();
    await accept(invitee, token);
    const res = await api.as(owner).post(`${invitationPath}/revoke`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITATION_NOT_PENDING');
  });
});

describe('resending an invitation', () => {
  it('replaces the token and extends an expired invitation', async () => {
    const { owner, invitationPath, invitation, email, token, invitee } = await setUp();
    await expire(invitation.id);
    await passCooldown(invitation.id);

    const res = await api.as(owner).post(`${invitationPath}/resend`);
    expect(res.status).toBe(200);
    sentInvitationResponse.parse(res.body);
    expect(res.body).toMatchObject({ status: 'PENDING', sendCount: 2, delivered: true });

    const newToken = api.outbox.lastTokenFor(email);
    expect(newToken).not.toBe(token);
    expect((await accept(invitee, token)).status).toBe(404);
    expect((await accept(invitee, newToken)).status).toBe(200);
  });

  it('must wait a minute, and stops after five deliveries', async () => {
    const { owner, invitationPath, invitation } = await setUp();
    const resend = () => api.as(owner).post(`${invitationPath}/resend`);

    const early = await resend();
    expect(early.status).toBe(429);
    expect(Number(early.headers['retry-after'])).toBeGreaterThan(50);

    for (let sent = 1; sent < 5; sent += 1) {
      await passCooldown(invitation.id);
      expect((await resend()).status).toBe(200);
    }
    await passCooldown(invitation.id);
    const res = await resend();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVITATION_RESEND_LIMIT');
  });

  it('is refused once the invitation is closed', async () => {
    const { owner, invitationPath, invitation } = await setUp();
    await api.as(owner).post(`${invitationPath}/revoke`);
    await passCooldown(invitation.id);
    expect((await api.as(owner).post(`${invitationPath}/resend`)).status).toBe(409);
  });

  it('does not let administrators resend an owner invitation', async () => {
    const { invitationPath, invitation, addMember } = await setUp({ roleKey: 'owner' });
    const { user } = await addMember('admin');
    await passCooldown(invitation.id);
    expect((await api.as(user).post(`${invitationPath}/resend`)).status).toBe(403);
  });
});
