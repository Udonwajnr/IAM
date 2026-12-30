import { z } from 'zod';
import { normalizeEmail } from './email.js';

// PostgreSQL cannot store NUL, and other control characters only serve to
// disguise text in interfaces and logs.
const NO_CONTROL_CHARACTERS = /^\P{Cc}*$/u;

/** A single line of human-entered text. */
export function text({ min = 1, max }) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(NO_CONTROL_CHARACTERS, 'Must not contain control characters');
}

export const emailInput = z
  .string()
  .max(254)
  .meta({ format: 'email' })
  .transform(normalizeEmail)
  .pipe(z.email({ error: 'Must be a valid email address' }));

const MAX_METADATA_ENTRIES = 50;

/** A flat object of the customer's own values. */
export const metadataInput = z
  .record(
    z
      .string()
      .max(40)
      .regex(/^[A-Za-z][\w.-]*$/),
    z.union([text({ min: 0, max: 500 }), z.number(), z.boolean(), z.null()]),
  )
  .refine(
    (metadata) => Object.keys(metadata).length <= MAX_METADATA_ENTRIES,
    `Must not have more than ${MAX_METADATA_ENTRIES} entries`,
  );

export const timestamp = z.iso.datetime();

export function pageOf(item) {
  return z.strictObject({ data: z.array(item), nextCursor: z.string().nullable() });
}
