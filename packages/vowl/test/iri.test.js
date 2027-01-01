import { isIri, isIriReference } from "vowl/iri";

test.each(["urn:A", "URN:lifecycle", "https://[::1]/π", "x+1.a-b:value"])(
  "ontology identifiers use generic IRI syntax for %s",
  (value) => {
    expect(isIri(value)).toBe(true);
    expect(isIriReference(value)).toBe(true);
  },
);

test.each(["https://[v1.a]/child", "1bad:name", "urn:space here", "urn:%zz"])(
  "rejects unsupported hosts and malformed IRI syntax in %s",
  (value) => {
    expect(isIri(value)).toBe(false);
    expect(isIriReference(value)).toBe(false);
  },
);

test("relative references are valid only where a base is available", () => {
  expect(isIri("../class#A")).toBe(false);
  expect(isIriReference("../class#A")).toBe(true);
});
