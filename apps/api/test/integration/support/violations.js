// Each helper asserts the PostgreSQL error code and the constraint's name, so a
// test cannot pass because some other rule rejected the write.
async function expectDatabaseError(operation, { sqlState, message }) {
  await expect(operation).rejects.toMatchObject({
    meta: {
      driverAdapterError: {
        cause: { originalCode: sqlState, originalMessage: expect.stringContaining(message) },
      },
    },
  });
}

export function expectUniqueViolation(operation, constraint) {
  return expectDatabaseError(operation, { sqlState: '23505', message: `"${constraint}"` });
}

export function expectForeignKeyViolation(operation, constraint) {
  return expectDatabaseError(operation, { sqlState: '23503', message: `"${constraint}"` });
}

export function expectCheckViolation(operation, constraint) {
  return expectDatabaseError(operation, { sqlState: '23514', message: `"${constraint}"` });
}

export function expectAppendOnlyViolation(operation) {
  return expectDatabaseError(operation, { sqlState: 'P0001', message: 'append-only' });
}

const LOCK_NOT_AVAILABLE = '55P03';

/**
 * Tries to empty a table, which has to lock it and all that refer to it. Other
 * test files use them at the same time, so this gives up long before PostgreSQL
 * would see a deadlock (1 second) and cancel the query of another test.
 */
export async function truncate(db, table) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.$transaction([
        db.$executeRawUnsafe(`SET LOCAL lock_timeout = '100ms'`),
        db.$executeRawUnsafe(`TRUNCATE ${table} CASCADE`),
      ]);
    } catch (err) {
      const code = err.meta?.driverAdapterError?.cause?.originalCode;
      if (code !== LOCK_NOT_AVAILABLE || attempt === 50) throw err;
    }
  }
}
