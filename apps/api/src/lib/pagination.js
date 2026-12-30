import { z } from 'zod';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const encodeCursor = (id) => Buffer.from(id).toString('base64url');
const decodeCursor = (cursor) => Buffer.from(cursor, 'base64url').toString();

/** Query parameters for a collection. `cursor` is parsed to the last seen ID. */
export const paginationQuery = {
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z
    .string()
    .max(100)
    .transform(decodeCursor)
    .pipe(z.uuid({ error: 'Invalid cursor' }))
    .optional(),
};

/**
 * Prisma arguments for one page ordered by ID, which for UUIDv7 is creation
 * order. One extra row is requested to learn whether another page exists.
 */
export function pageArguments({ cursor, limit, order = 'asc' }) {
  return {
    where: cursor ? { id: { [order === 'asc' ? 'gt' : 'lt']: cursor } } : {},
    orderBy: { id: order },
    take: limit + 1,
  };
}

/** Turns rows fetched with `pageArguments` into the collection response. */
export function toPage(rows, limit, mapRow) {
  const page = rows.slice(0, limit);
  return {
    data: page.map(mapRow),
    nextCursor: rows.length > limit ? encodeCursor(page.at(-1).id) : null,
  };
}
