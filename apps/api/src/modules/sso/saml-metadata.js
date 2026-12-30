import { normalizeCertificate } from './certificates.js';
import { childrenOf, isElement, NAMESPACES, parseXml, readAttribute } from './saml-xml.js';

const { METADATA, PROTOCOL, SIGNATURE } = NAMESPACES;
const REDIRECT_BINDING = 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect';

function only(elements, message) {
  if (elements.length !== 1) throw new Error(message);
  return elements[0];
}

/**
 * Reads the metadata document of a SAML identity provider. It is pasted by an
 * administrator, who vouches for it, so its own signature is not looked at.
 * Throws an error with a message for that administrator.
 */
export function readIdpMetadata(xml) {
  let root;
  try {
    root = parseXml(xml);
  } catch (cause) {
    throw new Error('Is not valid XML', { cause });
  }
  if (!isElement(root, METADATA, 'EntityDescriptor')) {
    throw new Error('Must be the metadata of one identity provider (an EntityDescriptor)');
  }
  const descriptor = only(
    childrenOf(root, METADATA, 'IDPSSODescriptor').filter((element) =>
      (readAttribute(element, 'protocolSupportEnumeration') ?? '').split(/\s+/).includes(PROTOCOL),
    ),
    'Must describe exactly one SAML 2.0 identity provider',
  );
  // `WantAuthnRequestsSigned` is not looked at. Some providers always say so, and
  // decide for each service provider. One that insists refuses the request itself.
  const service = childrenOf(descriptor, METADATA, 'SingleSignOnService').find(
    (element) => readAttribute(element, 'Binding') === REDIRECT_BINDING,
  );
  if (!service) throw new Error('Has no sign-on address for the HTTP-Redirect binding');

  // A key without `use` is for signing too.
  const certificates = childrenOf(descriptor, METADATA, 'KeyDescriptor')
    .filter((key) => readAttribute(key, 'use') !== 'encryption')
    .flatMap((key) => childrenOf(key, SIGNATURE, 'KeyInfo'))
    .flatMap((info) => childrenOf(info, SIGNATURE, 'X509Data'))
    .flatMap((data) => childrenOf(data, SIGNATURE, 'X509Certificate'))
    .map(({ textContent }) => normalizeCertificate(textContent));
  return {
    issuer: readAttribute(root, 'entityID') ?? '',
    ssoUrl: readAttribute(service, 'Location') ?? '',
    signingCertificates: [...new Set(certificates)],
  };
}
