import { execFileSync } from 'node:child_process';
import { dropTestDatabase, prismaCommand } from './test-database.js';

/** Builds the test database from nothing, which also proves the migrations run. */
export default async function globalSetup() {
  await dropTestDatabase();
  const { file, args, options } = prismaCommand('migrate', 'deploy');
  execFileSync(file, args, { ...options, stdio: ['ignore', 'ignore', 'inherit'] });
}
