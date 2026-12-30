import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * Creates the Prisma client. Connections are opened on first use.
 *
 * @param onQuery Receives how many seconds each query took, and nothing else.
 *   Its text and values can contain personal data.
 */
export function createDatabase({ url, onQuery }) {
  const adapter = new PrismaPg({ connectionString: url, connectionTimeoutMillis: 5_000 });
  const client = new PrismaClient({
    adapter,
    ...(onQuery && { log: [{ emit: 'event', level: 'query' }] }),
  });
  if (onQuery) client.$on('query', ({ duration }) => onQuery(duration / 1000));

  return {
    client,
    ping: () => client.$queryRaw`SELECT 1`,
    close: () => client.$disconnect(),
  };
}
