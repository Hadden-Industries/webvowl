import {
  isIri as validIri,
  isIriReference as validReference,
  parseIri,
} from "@hyperjump/uri";

// OWL uses generic RFC 3987 syntax, including short names like urn:A.
// Substitute only a syntactically valid scheme during validation to avoid
// scheme-specific restrictions in URI 2. Keep the original value for identity.
function valid(value, validate) {
  if (typeof value !== "string") {
    return false;
  }
  const generic = value.replace(/^[a-z][a-z0-9+.-]*:/i, "vowl:");
  if (!validate(generic)) {
    return false;
  }
  // IPvFuture hosts are unsupported by the ontology loader and URL stack.
  return !value.includes("[") || !/^\[v/i.test(parseIri(value).host);
}

export const isIri = (value) => valid(value, validIri);
export const isIriReference = (value) => valid(value, validReference);
