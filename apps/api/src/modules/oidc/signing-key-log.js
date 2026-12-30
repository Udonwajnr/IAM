import { AUDIT_EVENTS } from '../audit/audit-events.js';

const RETRY_MS = 30_000;

/**
 * Records in the audit log which keys sign tokens. Keys come from the
 * configuration, so a rotation is a deployment, and this notices it at startup.
 *
 * @param keySets The key set of each purpose, such as `{ ID_TOKEN: keySet }`.
 */
export function createSigningKeyLog({ store, keySets, logger }) {
  let timer;
  let isClosed = false;

  /** Safe to call in several processes at once: each change is recorded once. */
  const record = () =>
    store.transaction(async (tx) => {
      await tx.auditEvents.lockSigningKeys();
      for (const [purpose, { signingKeyId, algorithm }] of Object.entries(keySets)) {
        const previousKeyId = await tx.auditEvents.findLastSigningKeyId({ purpose });
        if (previousKeyId === signingKeyId) continue;
        await tx.auditEvents.record({
          auth: { request: {} },
          eventType: previousKeyId
            ? AUDIT_EVENTS.SIGNING_KEY_ROTATED
            : AUDIT_EVENTS.SIGNING_KEY_ACTIVATED,
          resourceType: 'signing_key',
          resourceId: signingKeyId,
          metadata: { purpose, algorithm, ...(previousKeyId && { previousKeyId }) },
        });
      }
    });

  return {
    record,

    /** The API starts without its database, so this keeps trying. Never rejects. */
    async start() {
      try {
        await record();
      } catch (err) {
        if (isClosed) return;
        logger.warn({ err }, 'Signing keys could not be recorded yet');
        timer = setTimeout(this.start.bind(this), RETRY_MS).unref();
      }
    },

    async close() {
      isClosed = true;
      clearTimeout(timer);
    },
  };
}
