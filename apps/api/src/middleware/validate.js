import { validationError } from '../lib/errors.js';

/**
 * Parses parts of the request and puts the results in `req.valid`. Handlers
 * must read from there, because the raw input may contain anything.
 *
 * @param schemas Zod schemas for any of `params`, `query` and `body`.
 */
export function validate(schemas) {
  return (req, _res, next) => {
    const valid = {};
    const details = [];

    for (const [part, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        valid[part] = result.data;
      } else {
        details.push(
          ...result.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
        );
      }
    }

    if (details.length > 0) {
      throw validationError(details);
    }
    req.valid = valid;
    next();
  };
}
