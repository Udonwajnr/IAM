/** Makes user input literal inside a LIKE pattern. Prisma does not do this. */
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

/** A Prisma filter for rows where any field contains the text, ignoring case. */
export function matchesAny(fields, search) {
  const contains = { contains: escapeLike(search), mode: 'insensitive' };
  return { OR: fields.map((field) => ({ [field]: contains })) };
}
