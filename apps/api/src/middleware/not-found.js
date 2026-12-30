import { notFoundError } from '../lib/errors.js';

export function notFound() {
  throw notFoundError();
}
