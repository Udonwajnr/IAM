import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { SignedXml } from 'xml-crypto';
import { createCertificate } from './certificates.js';

const EXCLUSIVE_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const id = () => `_${randomBytes(16).toString('hex')}`;
const at = (offsetSeconds) => new Date(Date.now() + offsetSeconds * 1000).toISOString();
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** Leaves an attribute out when its value is null. */
const attribute = (name, value) => (value === null ? '' : ` ${name}="${escape(value)}"`);

/** Signs one element of a document, as an identity provider does. */
function signXml(xml, { name, privateKey, algorithms = {} }) {
  const signer = new SignedXml({
    privateKey,
    signatureAlgorithm: algorithms.signature ?? 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: EXCLUSIVE_C14N,
  });
  const target = `//*[local-name(.)='${name}']`;
  signer.addReference({
    xpath: target,
    digestAlgorithm: algorithms.digest ?? 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', EXCLUSIVE_C14N],
  });
  signer.computeSignature(xml, {
    location: { reference: `${target}/*[local-name(.)='Issuer']`, action: 'after' },
  });
  return signer.getSignedXml();
}

/**
 * A SAML identity provider. It really signs, and every part of its answer can
 * be changed, to test what happens with a wrong one.
 */
export function createSamlIdp({
  entityId = 'https://idp.example/saml',
  ssoUrl = 'https://idp.example/sso',
  key,
} = {}) {
  const { privateKey, certificate } = key ?? createCertificate();

  /** The base64 that the browser would post. */
  function respond({
    acsUrl,
    audience,
    requestId,
    issuer = entityId,
    responseIssuer = issuer,
    destination = acsUrl,
    recipient = acsUrl,
    inResponseTo = requestId,
    subjectInResponseTo = inResponseTo,
    nameId = 'subject-1',
    nameIdFormat = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
    attributes = {},
    notBefore = -30,
    notOnOrAfter = 300,
    confirmedUntil = notOnOrAfter,
    issuedAt = 0,
    authnInstant = 0,
    contextClass = 'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
    status = 'Success',
    assertionId = id(),
    signs = ['Assertion'],
    signingKey = privateKey,
    algorithms,
    beforeSigning = (xml) => xml,
    afterSigning = (xml) => xml,
  }) {
    const statements = Object.entries(attributes)
      .map(
        ([name, values]) =>
          `<saml:Attribute Name="${escape(name)}">${[values]
            .flat()
            .map((value) => `<saml:AttributeValue>${escape(value)}</saml:AttributeValue>`)
            .join('')}</saml:Attribute>`,
      )
      .join('');
    const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${at(issuedAt)}"><saml:Issuer>${escape(issuer)}</saml:Issuer><saml:Subject>${nameId === null ? '' : `<saml:NameID${attribute('Format', nameIdFormat)}>${escape(nameId)}</saml:NameID>`}<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData${attribute('Recipient', recipient)}${attribute('InResponseTo', subjectInResponseTo)} NotOnOrAfter="${at(confirmedUntil)}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${at(notBefore)}" NotOnOrAfter="${at(notOnOrAfter)}">${audience === null ? '' : `<saml:AudienceRestriction><saml:Audience>${escape(audience)}</saml:Audience></saml:AudienceRestriction>`}</saml:Conditions><saml:AuthnStatement AuthnInstant="${at(authnInstant)}" SessionIndex="${id()}"><saml:AuthnContext><saml:AuthnContextClassRef>${contextClass}</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>${statements && `<saml:AttributeStatement>${statements}</saml:AttributeStatement>`}</saml:Assertion>`;
    let xml = beforeSigning(
      `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id()}" Version="2.0" IssueInstant="${at(issuedAt)}"${attribute('Destination', destination)}${attribute('InResponseTo', inResponseTo)}><saml:Issuer>${escape(responseIssuer)}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:${status}"/></samlp:Status>${status === 'Success' ? assertion : ''}</samlp:Response>`,
    );
    for (const name of signs) {
      xml = signXml(xml, { name, privateKey: signingKey, algorithms });
    }
    return Buffer.from(afterSigning(xml)).toString('base64');
  }

  return {
    entityId,
    ssoUrl,
    certificate,
    privateKey,
    respond,

    /** Reads the request from the address that the browser was sent to. */
    readRequest(url) {
      const { searchParams } = new URL(url);
      const xml = inflateRawSync(Buffer.from(searchParams.get('SAMLRequest'), 'base64')).toString();
      const read = (name) => xml.match(new RegExp(`${name}="([^"]*)"`))?.[1];
      return {
        xml,
        relayState: searchParams.get('RelayState'),
        requestId: read('ID'),
        acsUrl: read('AssertionConsumerServiceURL'),
        forceAuthn: read('ForceAuthn') === 'true',
        audience: xml.match(/<saml:Issuer[^>]*>([^<]*)</)[1],
      };
    },

    metadata: ({ certificates = [certificate], attributes = '', binding = 'HTTP-Redirect' } = {}) =>
      `<?xml version="1.0"?><md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"${attributes}>${certificates
        .map(
          (pem) =>
            `<md:KeyDescriptor use="signing"><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data><ds:X509Certificate>${pem.replace(/-----[^-]+-----/g, '')}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`,
        )
        .join(
          '',
        )}<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:${binding}" Location="${ssoUrl}"/></md:IDPSSODescriptor></md:EntityDescriptor>`,
  };
}
