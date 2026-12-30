import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createDatabase } from '../../../src/infrastructure/database.js';
import { getTestDatabaseUrl, prismaCommand } from '../support/test-database.js';

const database = createDatabase({ url: getTestDatabaseUrl() });
const db = database.client;

afterAll(() => database.close());

it('connects to the test database, not the development one', async () => {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  expect(name).toMatch(/_test$/);
});

it('has migrations that match the Prisma schema', async () => {
  const { file, args, options } = prismaCommand(
    'migrate',
    'diff',
    '--from-config-datasource',
    '--to-schema',
    'prisma/schema.prisma',
    '--exit-code',
  );
  // Exits with 2, and so rejects, when a migration is missing.
  const { stdout } = await promisify(execFile)(file, args, options);
  expect(stdout).toContain('No difference detected');
}, 20_000);

it('stores every timestamp with a time zone', async () => {
  const columns = await db.$queryRaw`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
      AND data_type IN ('timestamp without time zone', 'date')`;
  expect(columns).toEqual([]);
});

it('has no nullable list columns', async () => {
  const columns = await db.$queryRaw`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type = 'ARRAY' AND is_nullable = 'YES'`;
  expect(columns).toEqual([]);
});

// Without an index, deleting a parent row scans the whole child table.
it('supports every foreign key with an index', async () => {
  const foreignKeys = await db.$queryRaw`
    SELECT c.conname AS name, c.conrelid::int AS table_id,
      ARRAY(SELECT a.attname::text FROM unnest(c.conkey) k
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS columns
    FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`;
  const indexes = await db.$queryRaw`
    SELECT i.indrelid::int AS table_id,
      ARRAY(SELECT a.attname::text FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(num, position)
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.num
            ORDER BY k.position) AS columns
    FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
    WHERE t.relnamespace = 'public'::regnamespace`;

  // The columns for the tenant may be missing from the index when the rest of
  // the key already identifies the row.
  const isContext = (column) => ['organization_id', 'application_id'].includes(column);
  const supports = (index, columns) => {
    const end = index.columns.findIndex((column) => !columns.includes(column));
    const prefix = end === -1 ? index.columns : index.columns.slice(0, end);
    const missing = columns.filter((column) => !prefix.includes(column));
    if (prefix.length === 0) return false;
    if (missing.every((column) => column === 'organization_id')) return true;
    return prefix.some((column) => !isContext(column)) && missing.every(isContext);
  };

  const unsupported = foreignKeys.filter(
    (key) => !indexes.some((i) => i.table_id === key.table_id && supports(i, key.columns)),
  );
  expect(foreignKeys.length).toBeGreaterThan(0);
  expect(unsupported).toEqual([]);
});
