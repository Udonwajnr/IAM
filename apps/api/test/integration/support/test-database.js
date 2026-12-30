import { createDatabase } from '../../../src/infrastructure/database.js';

const TEST_DATABASE_NAME = /^[a-z0-9_]+_test$/;

/**
 * The test database sits beside the development one, with `_test` appended, so
 * tests can never be pointed at development data.
 */
function getTestDatabase() {
  const developmentUrl = process.env.DATABASE_URL;
  if (!developmentUrl) {
    throw new Error('DATABASE_URL is not set. Run `npm run setup:env` first.');
  }
  const url = new URL(developmentUrl);
  url.pathname += '_test';
  const name = url.pathname.slice(1);
  if (!TEST_DATABASE_NAME.test(name)) {
    throw new Error(`Refusing to use "${name}" as a test database.`);
  }
  return { developmentUrl, name, url: url.href };
}

export function getTestDatabaseUrl() {
  return getTestDatabase().url;
}

export async function dropTestDatabase() {
  const { developmentUrl, name } = getTestDatabase();
  const database = createDatabase({ url: developmentUrl });
  try {
    // An identifier cannot be a bound parameter. The name is validated above.
    await database.client.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await database.close();
  }
}

/** Runs the Prisma CLI against the test database. */
export function prismaCommand(...args) {
  return {
    file: 'npx',
    args: ['prisma', ...args],
    options: { env: { ...process.env, DATABASE_URL: getTestDatabaseUrl() } },
  };
}
