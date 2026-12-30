import { endUserMfa, userMfa } from '../mfa/mfa-domains.js';
import { createEndUserMfaRepository, createUserMfaRepository } from '../mfa/mfa.repository.js';
import { secretContextOf } from '../sso/sso-connection.service.js';
import { createSsoConnectionRepository } from '../sso/sso.repository.js';

const PAGE_SIZE = 100;

/**
 * Everything that is stored encrypted: how to read it, and what each secret was
 * tied to. Add every new kind here, or removing an old key would destroy it.
 */
export const createSecretKinds = (client) => [
  {
    repository: createSsoConnectionRepository(client),
    valueOf: ({ clientSecretEncrypted }) => clientSecretEncrypted,
    contextOf: secretContextOf,
  },
  ...[
    [createUserMfaRepository, userMfa],
    [createEndUserMfaRepository, endUserMfa],
  ].map(([createRepository, domain]) => ({
    repository: createRepository(client),
    valueOf: ({ secretEncrypted }) => secretEncrypted,
    contextOf: domain.secretContextOf,
  })),
];

/**
 * Encrypts every stored secret with the current key, so that a previous key can
 * be removed. Servers can keep running, and it can be run again.
 *
 * @param kinds From `createSecretKinds`.
 */
export async function reencryptSecrets({ kinds, secretBox }) {
  const counts = { reencrypted: 0, unreadable: 0 };

  async function reencrypt({ repository, valueOf, contextOf }, record) {
    const from = valueOf(record);
    if (secretBox.isCurrent(from)) return;
    const context = contextOf(record);
    let to;
    try {
      to = secretBox.encrypt(secretBox.decrypt(from, context), context);
    } catch {
      counts.unreadable += 1;
      return;
    }
    // One that was replaced meanwhile is already current.
    if (await repository.replaceSecret({ id: record.id, from, to })) counts.reencrypted += 1;
  }

  for (const kind of kinds) {
    let after;
    for (;;) {
      const page = await kind.repository.findSecrets({ after, limit: PAGE_SIZE });
      for (const record of page) await reencrypt(kind, record);
      if (page.length < PAGE_SIZE) break;
      after = page.at(-1).id;
    }
  }
  return counts;
}
