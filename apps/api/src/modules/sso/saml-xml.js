import { DOMParser } from '@xmldom/xmldom';

export const NAMESPACES = Object.freeze({
  ASSERTION: 'urn:oasis:names:tc:SAML:2.0:assertion',
  PROTOCOL: 'urn:oasis:names:tc:SAML:2.0:protocol',
  METADATA: 'urn:oasis:names:tc:SAML:2.0:metadata',
  SIGNATURE: 'http://www.w3.org/2000/09/xmldsig#',
});

// Declarations such as DOCTYPE and ENTITY. SAML has none, and they are how XML
// is made to read files or grow without end. Comments and CDATA may stay.
const DECLARATION = /<!(?!--|\[CDATA\[)/;

/**
 * Parses XML from outside, and throws when it is malformed or has a document
 * type. The SAML library uses the same parser, so both see the same document.
 */
export function parseXml(xml) {
  if (DECLARATION.test(xml)) throw new Error('XML must not have a document type');
  const refuse = (message) => {
    throw new Error(message);
  };
  const document = new DOMParser({
    errorHandler: { warning: refuse, error: refuse, fatalError: refuse },
  }).parseFromString(xml, 'text/xml');
  const isOneElement =
    document?.documentElement &&
    Array.from(document.childNodes).filter(({ nodeType }) => nodeType === 1).length === 1;
  if (!isOneElement) throw new Error('XML must have one root element');
  return document.documentElement;
}

export const isElement = (element, namespace, name) =>
  element.namespaceURI === namespace && element.localName === name;

/** The direct children with a name. */
export const childrenOf = (element, namespace, name) =>
  Array.from(element.childNodes).filter(
    (child) => child.nodeType === 1 && isElement(child, namespace, name),
  );

/** All descendants with a name, in any namespace, so that nothing hides in another. */
export const descendantsOf = (element, name) =>
  Array.from(element.getElementsByTagNameNS('*', name));

/** An attribute, or null when it is missing. */
export const readAttribute = (element, name) =>
  element.hasAttribute(name) ? element.getAttribute(name) : null;
