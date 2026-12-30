import { randomBytes } from 'node:crypto';

const MAX_BASE_LENGTH = 50;

/** Turns a name into a slug: "Café Zürich, Inc." becomes "cafe-zurich-inc". */
export function slugify(name) {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/^-+|-+$/g, '');
  // Names written without any Latin letters or digits leave nothing.
  return slug || 'organization';
}

export function withRandomSuffix(slug) {
  return `${slug}-${randomBytes(4).toString('hex')}`;
}
