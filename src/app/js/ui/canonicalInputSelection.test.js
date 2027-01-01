import { jest } from "@jest/globals";
jest.unstable_mockModule("../../css/canonicalMergeDialog.css", () => ({}));
const { selectCanonicalLocalSource, createCanonicalOntologySource } =
  await import("./canonicalInputSelection.js");
const { openOwl } = await import("vowl/owl");
const { inspectModel } = await import("vowl");
const { OWLOntologyLoaderConfiguration } = await import("owlapi/model");

test("oversized local input is rejected before reading or asking for its syntax", async () => {
  const file = {
    name: "large.owl",
    size: OWLOntologyLoaderConfiguration.defaults().maxInputBytes + 1,
    arrayBuffer: jest.fn(),
  };
  const select = jest.fn();
  await expect(
    selectCanonicalLocalSource({ file, select }),
  ).rejects.toMatchObject({ code: "RESOURCE_LIMIT_EXCEEDED" });
  expect(file.arrayBuffer).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

test("rejects oversized paste before scanning its leading whitespace or opening the format prompt", async () => {
  const text = " ".repeat(16384) + "{}";
  const defaults = OWLOntologyLoaderConfiguration.defaults();
  const limit = jest
    .spyOn(OWLOntologyLoaderConfiguration, "defaults")
    .mockReturnValue({ ...defaults, maxInputBytes: 8192 });
  const codeAt = jest.spyOn(String.prototype, "charCodeAt");
  const select = jest.fn(async () => null);
  try {
    await expect(
      selectCanonicalLocalSource({ text, select }),
    ).rejects.toMatchObject({ code: "RESOURCE_LIMIT_EXCEEDED" });
    expect(codeAt.mock.contexts).not.toContain(text);
    expect(select).not.toHaveBeenCalled();
  } finally {
    codeAt.mockRestore();
    limit.mockRestore();
  }
});

test.each([
  [
    "BOM, supplementary code points and lone surrogates",
    "\uFEFFé😀\uD800z\uDC00",
  ],
  [
    "a surrogate pair split at 4096 code units",
    "\uFEFF" + " ".repeat(4094) + "😀界",
  ],
  [
    "a lone high surrogate split at 8192 code units",
    " ".repeat(8191) + "\uD800z\uDC00",
  ],
])("matches native UTF-8 byte counts for %s", async (_case, text) => {
  const expectedBytes = new TextEncoder().encode(text).byteLength;
  const defaults = OWLOntologyLoaderConfiguration.defaults();
  const limit = jest.spyOn(OWLOntologyLoaderConfiguration, "defaults");
  const select = jest.fn(async () => ({
    kind: "owl",
    format: "turtle",
    documentIri: "urn:pasted",
  }));
  try {
    limit.mockReturnValue({ ...defaults, maxInputBytes: expectedBytes });
    await expect(selectCanonicalLocalSource({ text, select })).resolves.toEqual(
      {
        kind: "ontology-text",
        text,
        format: "turtle",
        documentIri: "urn:pasted",
        displayName: "Direct input",
      },
    );
    limit.mockReturnValue({ ...defaults, maxInputBytes: expectedBytes - 1 });
    await expect(
      selectCanonicalLocalSource({ text, select }),
    ).rejects.toMatchObject({ code: "RESOURCE_LIMIT_EXCEEDED" });
    expect(select).toHaveBeenCalledTimes(1);
  } finally {
    limit.mockRestore();
  }
});

test("uses one bounded measurement buffer and stops once multibyte paste exceeds its limit", async () => {
  const text = "界".repeat(16384);
  const defaults = OWLOntologyLoaderConfiguration.defaults();
  expect(new TextEncoder().encode(text).byteLength).toBe(49152);
  const limit = jest
    .spyOn(OWLOntologyLoaderConfiguration, "defaults")
    .mockReturnValue({ ...defaults, maxInputBytes: text.length });
  const entire = jest.spyOn(TextEncoder.prototype, "encode");
  const partial = jest.spyOn(TextEncoder.prototype, "encodeInto");
  const select = jest.fn(async () => null);
  try {
    await expect(
      selectCanonicalLocalSource({ text, select }),
    ).rejects.toMatchObject({ code: "RESOURCE_LIMIT_EXCEEDED" });
    expect(entire).not.toHaveBeenCalledWith(text);
    expect(partial).toHaveBeenCalled();
    const examinedCodeUnits = partial.mock.calls.reduce(
      (total, [piece]) => total + piece.length,
      0,
    );
    expect(examinedCodeUnits).toBeLessThan(text.length);
    const buffers = new Set(partial.mock.calls.map(([, buffer]) => buffer));
    expect(buffers.size).toBe(1);
    expect([...buffers][0].byteLength).toBeLessThanOrEqual(16384);
    expect(select).not.toHaveBeenCalled();
  } finally {
    entire.mockRestore();
    partial.mockRestore();
    limit.mockRestore();
  }
});

test("new ontology input admits the author's exact identity and escaped title", async () => {
  const label = 'A "new" ontology\nwith Unicode: Δ';
  const source = await createCanonicalOntologySource({
    request: async ({ resolveIri }) => {
      expect(() => resolveIri("relative")).toThrow();
      return { iri: resolveIri("urn:new:ontology"), text: label };
    },
  });
  const { model } = await openOwl(new TextEncoder().encode(source.text), {
    documentIri: source.documentIri,
    mediaType: "text/turtle",
  });
  const inspection = inspectModel(model);
  expect(inspection.records.ontology.iri).toBe("urn:new:ontology");
  expect(inspection.records.ontology.annotations).toContainEqual(
    expect.objectContaining({
      predicate: "http://purl.org/dc/elements/1.1/title",
      value: expect.objectContaining({ lexical: label }),
    }),
  );
  expect(inspection.occurrences).toEqual([]);
  expect(
    await createCanonicalOntologySource({ request: async () => null }),
  ).toBeNull();
});

test("local input retains exact bytes, including a BOM, without text decoding", async () => {
  const bytes = new Uint8Array([239, 187, 191, 65, 13, 10]);
  const file = {
    name: "ontology.owl",
    arrayBuffer: jest.fn(async () => bytes.buffer),
    text: jest.fn(() => {
      throw new Error("Must not decode original bytes");
    }),
  };
  const select = jest.fn();
  const source = await selectCanonicalLocalSource({ file, select });
  expect(source).toEqual({
    kind: "ontology-bytes",
    bytes,
    displayName: file.name,
    localSource: true,
  });
  expect(select).not.toHaveBeenCalled();
  expect(file.text).not.toHaveBeenCalled();
});

test("cancelling document context publishes no source after its bytes have been acquired", async () => {
  const file = {
    name: "cancel.owl",
    arrayBuffer: jest.fn(async () => new TextEncoder().encode("{}").buffer),
  };
  expect(
    await selectCanonicalLocalSource({ file, select: async () => null }),
  ).toBeNull();
  expect(file.arrayBuffer).toHaveBeenCalledTimes(1);
});

test("extensionless input opens directly and leaves syntax to the native loader", async () => {
  const bytes = new TextEncoder().encode(
    "Ontology(<urn:A> Declaration(Class(<urn:B>)))",
  );
  const file = {
    name: "extensionless",
    arrayBuffer: jest.fn(async () => bytes.buffer),
  };
  const select = jest.fn();
  const source = await selectCanonicalLocalSource({ file, select });
  expect(file.arrayBuffer).toHaveBeenCalledTimes(1);
  expect(select).not.toHaveBeenCalled();
  expect(source.format).toBeUndefined();
  expect(source.localSource).toBe(true);
  expect(source.bytes).toEqual(bytes);
});

test("local JSON-LD keeps reader selection without a document IRI", async () => {
  const bytes = new TextEncoder().encode('{"@id":"#Thing"}');
  const select = jest.fn(async () => ({ kind: "owl", format: "jsonld" }));
  const file = { name: "local.jsonld", arrayBuffer: async () => bytes.buffer };
  await expect(selectCanonicalLocalSource({ file, select })).resolves.toEqual({
    kind: "ontology-bytes",
    localSource: true,
    format: "jsonld",
    displayName: file.name,
    bytes,
  });
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ requireReader: true, localFile: true }),
  );
});

test.each([
  "{ <urn:term> a <http://www.w3.org/2002/07/owl#Class> . }",
  "[] a <http://www.w3.org/2002/07/owl#Class> .",
])("a local RDF input starting with a bracket opens directly", async (text) => {
  const bytes = new TextEncoder().encode(text);
  const select = jest.fn();
  await expect(
    selectCanonicalLocalSource({
      file: { name: "extensionless", arrayBuffer: async () => bytes.buffer },
      select,
    }),
  ).resolves.toMatchObject({
    kind: "ontology-bytes",
    bytes,
    localSource: true,
  });
  expect(select).not.toHaveBeenCalled();
});

test("JSON input retains explicit reader selection instead of being reinterpreted as OWL", async () => {
  const select = jest.fn(async () => ({ kind: "canonical" }));
  await selectCanonicalLocalSource({
    text: '{"header":{},"@context":{}}',
    select,
  });
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ requireReader: true }),
  );
});

test("JSON reader choice precedes validation even for incomplete JSON with a byte-order mark", async () => {
  const bytes = new TextEncoder().encode('\uFEFF \n{"header":');
  const select = jest.fn(async () => null);
  await selectCanonicalLocalSource({
    file: { name: "extensionless", arrayBuffer: async () => bytes.buffer },
    select,
  });
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ requireReader: true }),
  );
});

test.each(['"text"', "42", "-1", "true", "false", "null", "[]"])(
  "JSON scalar or array %s requires its reader before admission",
  async (text) => {
    const select = jest.fn(async () => null);
    await selectCanonicalLocalSource({ text, select });
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({ requireReader: true }),
    );
  },
);

test.each([
  "foaf:Person a owl:Class .",
  "test:Thing a owl:Class .",
  "name:Thing a owl:Class .",
])(
  "JSON reader hints do not claim a Turtle prefixed name: %s",
  async (text) => {
    const select = jest.fn(async () => null);
    await selectCanonicalLocalSource({ text, select });
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({ requireReader: false }),
    );
  },
);

test("retiring an input while it is read prevents publication of the local source", async () => {
  const abort = new AbortController();
  const file = {
    name: "cancel.owl",
    arrayBuffer: async () => {
      abort.abort();
      return new ArrayBuffer(0);
    },
  };
  await expect(
    selectCanonicalLocalSource({
      file,
      signal: abort.signal,
      select: async () => ({ kind: "canonical" }),
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
});

test("pasted JSON follows the explicit reader choice, without shape guessing", async () => {
  const text = '{"header":{},"@context":{}}';
  const source = await selectCanonicalLocalSource({
    text,
    select: async () => ({
      kind: "owl",
      format: "jsonld",
      documentIri: "urn:pasted",
    }),
  });
  expect(source).toEqual({
    kind: "ontology-text",
    text,
    format: "jsonld",
    documentIri: "urn:pasted",
    displayName: "Direct input",
  });
});
