import { emailInput, text } from '../../lib/schemas.js';
import { httpsUrl, usernameInput } from '../end-users/end-user.schemas.js';

/**
 * The only fields of an end user that a provider can fill, with the claims of
 * OpenID Connect Core section 5.1 that fill them by default. Anything else that
 * a provider sends, such as groups, is ignored.
 */
export const DEFAULT_SOURCES = Object.freeze({
  email: 'email',
  name: 'name',
  givenName: 'given_name',
  familyName: 'family_name',
  username: 'preferred_username',
  picture: 'picture',
});

/** The rules that apply when anyone else sets these fields. */
const SCHEMAS = {
  email: emailInput,
  name: text({ max: 200 }),
  givenName: text({ max: 100 }),
  familyName: text({ max: 100 }),
  username: usernameInput,
  picture: httpsUrl,
};

/**
 * Picks what a connection may use. A value that is missing or not valid is left
 * out, and `ignored` names the fields where that happened.
 *
 * @param mapping Other sources than the default, or null to leave a field out.
 */
export function mapAttributes(attributes, mapping) {
  const fields = {};
  const ignored = [];
  for (const [field, source] of Object.entries({ ...DEFAULT_SOURCES, ...mapping })) {
    if (source === null || !Object.hasOwn(attributes, source)) continue;
    const { success, data } = SCHEMAS[field].safeParse(attributes[source]);
    if (success) fields[field] = data;
    else ignored.push(field);
  }
  return { fields, ignored };
}
