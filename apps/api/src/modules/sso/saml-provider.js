import { randomBytes } from 'node:crypto';
import { generateServiceProviderMetadata, SAML, ValidateInResponseTo } from '@node-saml/node-saml';
import { readSamlMethods } from './authentication-methods.js';
import { findValidCertificates } from './certificates.js';
import { FederationError } from './federation-error.js';
import { toAuthenticationTime } from './sign-in-time.js';
import {
  childrenOf,
  descendantsOf,
  isElement,
  NAMESPACES,
  parseXml,
  readAttribute,
} from './saml-xml.js';

const { ASSERTION, PROTOCOL } = NAMESPACES;
const CLOCK_SKEW_MS = 60 * 1000;
const MAX_ASSERTION_AGE_MS = 10 * 60 * 1000;
const SUCCESS = 'urn:oasis:names:tc:SAML:2.0:status:Success';
const BEARER = 'urn:oasis:names:tc:SAML:2.0:cm:bearer';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Without SHA-1, which the library still accepts, and without any shared secret. */
const ALGORITHMS = {
  SignatureMethod: [
    'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    'http://www.w3.org/2001/04/xmldsig-more#rsa-sha512',
    'http://www.w3.org/2007/05/xmldsig-more#sha256-rsa-MGF1',
  ],
  DigestMethod: [
    'http://www.w3.org/2001/04/xmlenc#sha256',
    'http://www.w3.org/2001/04/xmlenc#sha512',
  ],
};

const NAME_ID = 'urn:oasis:names:tc:SAML:2.0:nameid-format:';
/** Formats that name another person, or nobody, some day. */
const UNSTABLE_FORMATS = [
  `${NAME_ID}transient`,
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  `${NAME_ID}emailAddress`,
];

const refuse = (reason, options) => {
  throw new FederationError(reason, options);
};

/** What went wrong in the library, which only gives messages. Tests pin these. */
function reasonOf(message) {
  if (/already been received/.test(message)) return 'REPLAYED';
  if (/signature/i.test(message)) return 'INVALID_SIGNATURE';
  if (/audience/i.test(message)) return 'INVALID_AUDIENCE';
  if (/issuer/i.test(message)) return 'INVALID_ISSUER';
  if (/expired|not yet valid|subject confirmation|NotOnOrAfter/i.test(message)) return 'EXPIRED';
  return 'INVALID_ASSERTION';
}

function decode(samlResponse) {
  const base64 = samlResponse.replace(/\s+/g, '');
  if (!BASE64.test(base64)) refuse('MALFORMED_RESPONSE');
  try {
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(base64, 'base64'));
    return { xml, response: parseXml(xml) };
  } catch (cause) {
    return refuse('MALFORMED_RESPONSE', { cause });
  }
}

/**
 * What can be refused before looking at the signature. The library checks less
 * of the envelope, and only warns about some of it.
 */
function checkEnvelope(response, { connection, acsUrl, requestId }) {
  if (!isElement(response, PROTOCOL, 'Response')) refuse('MALFORMED_RESPONSE');

  const status = childrenOf(response, PROTOCOL, 'Status').flatMap((element) =>
    childrenOf(element, PROTOCOL, 'StatusCode'),
  );
  if (status.length !== 1) refuse('MALFORMED_RESPONSE');
  if (readAttribute(status[0], 'Value') !== SUCCESS) refuse('REFUSED_BY_PROVIDER');

  if (descendantsOf(response, 'EncryptedAssertion').length > 0) refuse('ENCRYPTED_ASSERTION');
  // Moving a signed assertion aside and adding another is how signatures are
  // wrapped, so a second one is refused wherever it is.
  const assertions = descendantsOf(response, 'Assertion');
  if (
    assertions.length !== 1 ||
    assertions[0].parentNode !== response ||
    !isElement(assertions[0], ASSERTION, 'Assertion')
  ) {
    refuse('INVALID_ASSERTION');
  }

  for (const [name, allowed] of Object.entries(ALGORITHMS)) {
    const isWeak = descendantsOf(response, name).some(
      (element) => !allowed.includes(readAttribute(element, 'Algorithm')),
    );
    if (isWeak) refuse('WEAK_ALGORITHM');
  }

  // SAML bindings, section 3.5.5.2: a signed message must name its destination.
  const destination = readAttribute(response, 'Destination');
  const isSigned = childrenOf(response, NAMESPACES.SIGNATURE, 'Signature').length > 0;
  if (destination === null ? isSigned : destination !== acsUrl) refuse('INVALID_DESTINATION');
  if (readAttribute(response, 'InResponseTo') !== requestId) refuse('INVALID_IN_RESPONSE_TO');
  const issuers = childrenOf(response, ASSERTION, 'Issuer');
  if (issuers.some(({ textContent }) => textContent !== connection.issuer)) {
    refuse('INVALID_ISSUER');
  }
}

/** SAML profiles, section 4.1.4.3. One confirmation has to meet all of it. */
function checkConfirmation(subject, { acsUrl, requestId, now }) {
  const confirmations = childrenOf(subject, ASSERTION, 'SubjectConfirmation')
    .filter((element) => readAttribute(element, 'Method') === BEARER)
    .flatMap((element) => childrenOf(element, ASSERTION, 'SubjectConfirmationData'));
  if (confirmations.length === 0) refuse('INVALID_CONFIRMATION');
  const forUs = confirmations.filter((data) => readAttribute(data, 'Recipient') === acsUrl);
  if (forUs.length === 0) refuse('INVALID_RECIPIENT');
  const answers = forUs.filter((data) => readAttribute(data, 'InResponseTo') === requestId);
  if (answers.length === 0) refuse('INVALID_IN_RESPONSE_TO');
  const isInTime = answers.some((data) => {
    const end = Date.parse(readAttribute(data, 'NotOnOrAfter') ?? '');
    return end > now - CLOCK_SKEW_MS && !data.hasAttribute('NotBefore');
  });
  if (!isInTime) refuse('EXPIRED');
}

function readAttributes(assertion) {
  const attributes = new Map();
  for (const statement of childrenOf(assertion, ASSERTION, 'AttributeStatement')) {
    for (const attribute of childrenOf(statement, ASSERTION, 'Attribute')) {
      const name = readAttribute(attribute, 'Name');
      const values = childrenOf(attribute, ASSERTION, 'AttributeValue').map(
        ({ textContent }) => textContent,
      );
      attributes.set(name, [...(attributes.get(name) ?? []), ...values]);
    }
  }
  return attributes;
}

/** The identifier that stays with a person, or a refusal when there is none. */
function readSubject(subject, attributes, { subjectAttribute }) {
  if (subjectAttribute) {
    const values = attributes.get(subjectAttribute) ?? [];
    return values.length === 1 ? values[0] : refuse('SUBJECT_MISSING');
  }
  const nameIds = childrenOf(subject, ASSERTION, 'NameID');
  if (nameIds.length !== 1) refuse('SUBJECT_MISSING');
  const [{ textContent: value }] = nameIds;
  const format = readAttribute(nameIds[0], 'Format');
  const isPersistent = format === `${NAME_ID}persistent`;
  // Without a clear format, what looks like an address is one.
  if (UNSTABLE_FORMATS.includes(format) || (!isPersistent && value.includes('@'))) {
    refuse('SUBJECT_NOT_PERMANENT');
  }
  return value;
}

/** Reads the content of an assertion whose signature has been verified. */
function readAssertion(assertion, { connection, acsUrl, requestId, now }) {
  const [issuer] = childrenOf(assertion, ASSERTION, 'Issuer');
  if (issuer?.textContent !== connection.issuer) refuse('INVALID_ISSUER');
  const subjects = childrenOf(assertion, ASSERTION, 'Subject');
  if (subjects.length !== 1) refuse('SUBJECT_MISSING');
  checkConfirmation(subjects[0], { acsUrl, requestId, now });

  const [statement] = childrenOf(assertion, ASSERTION, 'AuthnStatement');
  if (!statement) refuse('INVALID_ASSERTION');
  const sessionEnd = readAttribute(statement, 'SessionNotOnOrAfter');
  if (sessionEnd !== null && !(Date.parse(sessionEnd) > now - CLOCK_SKEW_MS)) refuse('EXPIRED');
  const contextClass =
    childrenOf(statement, ASSERTION, 'AuthnContext')
      .flatMap((context) => childrenOf(context, ASSERTION, 'AuthnContextClassRef'))
      .map(({ textContent }) => textContent.trim())[0] ?? null;

  const attributes = readAttributes(assertion);
  return {
    issuer: connection.issuer,
    subject: readSubject(subjects[0], attributes, connection),
    /** The value of an attribute that has exactly one. */
    attributes: Object.fromEntries(
      [...attributes].filter(([, values]) => values.length === 1).map(([k, [v]]) => [k, v]),
    ),
    // SAML has no standard way to say that an address was verified.
    isEmailVerified: false,
    authenticatedAt: toAuthenticationTime(
      Date.parse(readAttribute(statement, 'AuthnInstant') ?? ''),
      now,
    ),
    authenticationMethods: readSamlMethods(contextClass),
    contextClass,
  };
}

/**
 * Signs people in through SAML 2.0 identity providers: web browser single
 * sign-on, started here, with HTTP-Redirect for requests and HTTP-POST for
 * responses. The library verifies signatures. This adds what it leaves open.
 *
 * @param replayCache Remembers assertions. `remember(key, expiresAt)` returns
 *   false for one that is known.
 */
export function createSamlProvider({ serviceProvider, replayCache }) {
  function createSaml(connection, options) {
    const acsUrl = serviceProvider.samlAcsUrl(connection);
    return new SAML({
      callbackUrl: acsUrl,
      issuer: serviceProvider.samlEntityId(connection),
      audience: serviceProvider.samlEntityId(connection),
      entryPoint: connection.ssoUrl,
      idpIssuer: connection.issuer,
      identifierFormat: null,
      disableRequestedAuthnContext: true,
      wantAssertionsSigned: true,
      // Checked when it is signed. The signature of the assertion is what counts.
      wantAuthnResponseSigned: false,
      validateInResponseTo: ValidateInResponseTo.always,
      rejectReplayedAssertions: true,
      acceptedClockSkewMs: CLOCK_SKEW_MS,
      maxAssertionAgeMs: MAX_ASSERTION_AGE_MS,
      ...options,
    });
  }

  /** The library's cache. It knows the one request that may be answered. */
  const createRequestCache = ({ connection, requestId, startedAt }) => {
    let isOpen = true;
    const get = (key) => (isOpen && key === requestId ? new Date(startedAt).toISOString() : null);
    const remove = (key) => {
      const value = get(key);
      if (value) isOpen = false;
      return value;
    };
    return {
      saveAsync: async () => null,
      getAsync: async (key) => get(key),
      removeAsync: async (key) => remove(key) && key,
      consumeAsync: async (key) => remove(key),
      saveIfAbsentAsync: (key, _value, expiresAt) =>
        replayCache.remember(`${connection.id} ${key}`, expiresAt),
    };
  };

  return {
    /** Returns the address to send the browser to, and what to remember. */
    async start(connection, { state, signedInAfter }) {
      const requestId = `_${randomBytes(20).toString('hex')}`;
      const saml = createSaml(connection, {
        idpCert: connection.signingCertificates,
        generateUniqueId: () => requestId,
        forceAuthn: signedInAfter !== null,
      });
      return { url: await saml.getAuthorizeUrlAsync(state, {}), checks: { requestId } };
    },

    /** Verifies a response, and returns who signed in. */
    async finish(connection, { samlResponse, checks: { requestId }, startedAt }) {
      const now = Date.now();
      const acsUrl = serviceProvider.samlAcsUrl(connection);
      const { xml, response } = decode(samlResponse);
      checkEnvelope(response, { connection, acsUrl, requestId });

      const idpCert = findValidCertificates(connection.signingCertificates);
      if (idpCert.length === 0) refuse('CERTIFICATE_EXPIRED');
      const saml = createSaml(connection, {
        idpCert,
        cacheProvider: createRequestCache({ connection, requestId, startedAt }),
      });
      let profile;
      try {
        ({ profile } = await saml.validatePostResponseAsync({
          SAMLResponse: Buffer.from(xml).toString('base64'),
        }));
      } catch (cause) {
        if (cause.isUnavailable) throw cause;
        refuse(reasonOf(cause.message), { cause });
      }
      if (!profile) refuse('INVALID_ASSERTION');
      // Only what the signature covers, never the document that arrived.
      const verified = parseXml(profile.getAssertionXml());
      return readAssertion(verified, { connection, acsUrl, requestId, now });
    },

    /** What the administrator of the identity provider needs. */
    getMetadata: (connection) =>
      generateServiceProviderMetadata({
        issuer: serviceProvider.samlEntityId(connection),
        callbackUrl: serviceProvider.samlAcsUrl(connection),
        identifierFormat: null,
        wantAssertionsSigned: true,
      }),
  };
}
