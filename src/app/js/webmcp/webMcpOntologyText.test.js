import { jest } from "@jest/globals";
import { OWLOntologyLoaderConfiguration } from "owlapi/model";
import { canonicalControllerHarness } from "../../test/canonicalControllerHarness.js";
import { createWebMcpToolDispatch } from "./webMcpToolContracts.js";

const OWL = "http://www.w3.org/2002/07/owl#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const CLASS_IRI = "urn:pasted:Class";
const DOCUMENT_IRI = "https://example.test/pasted";
const RELATIVE_NAME = "FixtureRelativeName";
const ABSOLUTE_TEXT = `<urn:pasted:Ontology> a <${OWL}Ontology> .\n<${CLASS_IRI}> a <${OWL}Class> .`;
const RELATIVE_TEXT = `<#${RELATIVE_NAME}> a <${OWL}Class> .`;
const AGENT_LIMIT_BYTES = 1048576;
const encoder = new TextEncoder();

function withTurtleComment(text, byteLength) {
  const prefix = `${text}\n#`;
  const paddingBytes = byteLength - encoder.encode(prefix).byteLength;
  return (
    prefix +
    "é".repeat(Math.floor(paddingBytes / 2)) +
    "x".repeat(paddingBytes % 2)
  );
}

async function openFixture(options) {
  const h = await canonicalControllerHarness(options);
  const { callWebMcpTool } = createWebMcpToolDispatch({
    webVowlController: h.controller,
  });
  return {
    ...h,
    callWebMcpTool,
    loadText(text, { format = "turtle", displayName } = {}) {
      return callWebMcpTool("load_ontology", {
        source: {
          kind: "ontology-text",
          text,
          format,
          ...(displayName ? { displayName } : {}),
        },
      });
    },
  };
}

async function expectClass(h, iri) {
  const result = await h.callWebMcpTool("find_ontology_elements", {
    query: iri,
    includeNeighborhood: false,
  });
  expect(result).toMatchObject({ isSuccess: true });
  expect(result.toolResult.matches).toContainEqual(
    expect.objectContaining({
      ontologyElementReference: expect.objectContaining({ kind: "class", iri }),
    }),
  );
}

function selectCurrentClass(h) {
  const reference = h.reference();
  expect(
    h.double.emit({
      kind: "rendered-element-selection-changed",
      loadGeneration: h.controller.getState().loadGeneration,
      payload: { selectedOntologyElementReferences: [reference] },
    }),
  ).toBe(true);
  const current = h.controller.getState();
  expect(current.selection).toContainEqual(reference);
  return current;
}

test.each([
  ["absolute IRI", ABSOLUTE_TEXT, CLASS_IRI],
  [
    "document-declared base",
    `@base <${DOCUMENT_IRI}> .\n${RELATIVE_TEXT}`,
    `${DOCUMENT_IRI}#${RELATIVE_NAME}`,
  ],
])(
  "WebMCP opens self-contained OWL text with a %s",
  async (_case, text, iri) => {
    const network = jest.fn(async () => {
      throw new Error("Unexpected acquisition");
    });
    const h = await openFixture({ resolver: { loadBytes: network } });
    try {
      const result = await h.loadText(text, { displayName: "Pasted Turtle" });
      expect(result).toMatchObject({
        isSuccess: true,
        toolResult: { loadGeneration: 2, status: "ready" },
      });
      const source = h.controller.getState().source;
      expect(source).toMatchObject({
        kind: "ontology-text",
        displayName: "Pasted Turtle",
      });
      expect(source).not.toHaveProperty("identity");
      expect(h.controller.getOriginalSources()).toMatchObject([
        { documentIri: null, available: true },
      ]);
      await expectClass(h, iri);
      expect(network).not.toHaveBeenCalled();
    } finally {
      h.controller.dispose();
    }
  },
);

test("missing base gets bounded repair guidance and leaves the accepted ontology available", async () => {
  const h = await openFixture();
  try {
    const previous = selectCurrentClass(h);
    const result = await h.loadText(RELATIVE_TEXT);
    expect(result).toMatchObject({
      isSuccess: false,
      error: {
        operation: "load_ontology",
        code: "SOURCE_REJECTED",
        message: expect.stringMatching(/base IRI.*absolute/u),
        isRetryable: false,
      },
    });
    expect(result.error.message.length).toBeLessThanOrEqual(256);
    expect(result.error.message).not.toContain(RELATIVE_NAME);
    expect(h.controller.getState()).toMatchObject({
      loadGeneration: previous.loadGeneration,
      source: previous.source,
      selection: previous.selection,
      error: { details: { reason: "MAPPING_BASE_REQUIRED" } },
    });
    await expectClass(h, "urn:A");
  } finally {
    h.controller.dispose();
  }
});

test.each([
  ["malformed Turtle", "turtle", `${RELATIVE_TEXT}\n<unfinished`],
  [
    "relative IRI in N-Triples",
    "ntriples",
    `<#${RELATIVE_NAME}> <${RDF}type> <${OWL}Class> .`,
  ],
])(
  "%s keeps the parser error and generic public projection",
  async (_case, format, text) => {
    const h = await openFixture();
    try {
      await expect(h.loadText(text, { format })).resolves.toEqual({
        isSuccess: false,
        error: {
          operation: "load_ontology",
          code: "TOOL_FAILED",
          message: "The operation could not be completed.",
          isRetryable: false,
        },
      });
      expect(h.controller.getState().error.details.reason).toBe(
        "MAPPING_SYNTAX_INVALID",
      );
      await expectClass(h, "urn:A");
    } finally {
      h.controller.dispose();
    }
  },
);

test.each([
  ["documentIri", DOCUMENT_IRI],
  ["fallbackBaseIri", DOCUMENT_IRI],
  ["localSource", true],
  ["url", DOCUMENT_IRI],
  ["authority", "same-origin"],
  ["format", "unavailable-format"],
])("refuses the caller's %s before starting a load", async (field, value) => {
  const h = await openFixture();
  try {
    const previous = selectCurrentClass(h);
    await expect(
      h.callWebMcpTool("load_ontology", {
        source: {
          kind: "ontology-text",
          text: ABSOLUTE_TEXT,
          format: "turtle",
          [field]: value,
        },
      }),
    ).resolves.toMatchObject({
      isSuccess: false,
      error: { code: "INVALID_TOOL_INPUT" },
    });
    expect(h.controller.getState()).toBe(previous);
    await expectClass(h, "urn:A");
  } finally {
    h.controller.dispose();
  }
});

test("WebMCP accepts the exact UTF-8 byte budget and refuses an extra byte before loading", async () => {
  const h = await openFixture();
  try {
    const text = withTurtleComment(ABSOLUTE_TEXT, AGENT_LIMIT_BYTES);
    expect(encoder.encode(text).byteLength).toBe(AGENT_LIMIT_BYTES);
    expect(encoder.encode(text + "x").byteLength).toBe(AGENT_LIMIT_BYTES + 1);
    await expect(h.loadText(text)).resolves.toMatchObject({ isSuccess: true });
    await expectClass(h, CLASS_IRI);
    const previous = h.controller.getState();
    await expect(h.loadText(text + "x")).resolves.toMatchObject({
      isSuccess: false,
      error: { code: "INVALID_TOOL_INPUT" },
    });
    expect(h.controller.getState()).toBe(previous);
    await expectClass(h, CLASS_IRI);
  } finally {
    h.controller.dispose();
  }
});

test("a superseded agent text operation cannot publish after the replacement", async () => {
  const h = await openFixture();
  const gate = h.deferWorker("open-owl-model");
  const loading = h.loadText(ABSOLUTE_TEXT);
  try {
    expect(
      await Promise.race([
        gate.started.promise.then(() => "worker"),
        loading.then(() => "finished"),
      ]),
    ).toBe("worker");
    await h.load("urn:replacement");
    const replacement = h.controller.getState();
    expect(replacement.source.identity).toBe("urn:replacement");
    gate.resolve();
    await expect(loading).resolves.toMatchObject({ isSuccess: false });
    expect(h.controller.getState()).toBe(replacement);
    await expectClass(h, "urn:A");
  } finally {
    gate.resolve();
    await loading;
    h.controller.dispose();
  }
});

test.each(["ontology-text", "vowl-json-text"])(
  "the controller refuses oversized %s before cloning or encoding the source",
  async (kind) => {
    const h = await openFixture();
    const source = {
      kind,
      text: "界".repeat(80),
      ...(kind === "ontology-text"
        ? { format: "turtle", documentIri: DOCUMENT_IRI }
        : {}),
    };
    const policy = OWLOntologyLoaderConfiguration.defaults();
    const byteLimit = jest
      .spyOn(OWLOntologyLoaderConfiguration, "defaults")
      .mockReturnValue({ ...policy, maxInputBytes: 160 });
    const clone = jest.spyOn(globalThis, "structuredClone");
    const nativeEncode = jest.spyOn(TextEncoder.prototype, "encode");
    try {
      // A string-length comparison alone would admit the input to the encoder.
      expect(source.text.length).toBeLessThan(160);
      expect(encoder.encode(source.text).byteLength).toBe(240);
      nativeEncode.mockClear();
      const previous = selectCurrentClass(h);
      await expect(h.controller.loadOntology({ source })).rejects.toMatchObject(
        { code: "RESOURCE_LIMIT_EXCEEDED" },
      );
      expect(clone).not.toHaveBeenCalledWith(source);
      expect(nativeEncode).not.toHaveBeenCalledWith(source.text);
      expect(h.controller.getState()).toBe(previous);
      await expectClass(h, "urn:A");
    } finally {
      clone.mockRestore();
      nativeEncode.mockRestore();
      byteLimit.mockRestore();
      h.controller.dispose();
    }
  },
);

test("direct human-context text larger than the agent cap remains admissible", async () => {
  const h = await openFixture();
  try {
    const text = withTurtleComment(RELATIVE_TEXT, AGENT_LIMIT_BYTES + 1);
    expect(encoder.encode(text).byteLength).toBe(AGENT_LIMIT_BYTES + 1);
    await expect(
      h.controller.loadOntology({
        source: {
          kind: "ontology-text",
          text,
          format: "turtle",
          documentIri: DOCUMENT_IRI,
          displayName: "Direct input",
        },
      }),
    ).resolves.toMatchObject({
      status: "ready",
      source: { identity: DOCUMENT_IRI, displayName: "Direct input" },
    });
    await expectClass(h, `${DOCUMENT_IRI}#${RELATIVE_NAME}`);
  } finally {
    h.controller.dispose();
  }
});

test("embedding text source accessors are evaluated once by the retained snapshot", async () => {
  const h = await openFixture();
  const readKind = jest.fn(() => "ontology-text");
  const readText = jest.fn(() => ABSOLUTE_TEXT);
  const source = {
    get kind() {
      return readKind();
    },
    get text() {
      return readText();
    },
    format: "turtle",
    documentIri: DOCUMENT_IRI,
  };
  try {
    await h.controller.loadOntology({ source });
    expect(readKind).toHaveBeenCalledTimes(1);
    expect(readText).toHaveBeenCalledTimes(1);
    await expectClass(h, CLASS_IRI);
  } finally {
    h.controller.dispose();
  }
});

test("file base recovery and retrieval-based remote resolution retain their respective identities", async () => {
  const bytes = encoder.encode(RELATIVE_TEXT);
  const loadBytes = jest.fn(async (documentIri) => ({ documentIri, bytes }));
  const h = await openFixture({ resolver: { loadBytes } });
  try {
    const source = {
      kind: "ontology-bytes",
      bytes,
      localSource: true,
      displayName: "input.ttl",
      format: "turtle",
    };
    await expect(h.controller.loadOntology({ source })).rejects.toMatchObject({
      code: "MAPPING_BASE_REQUIRED",
    });
    await h.controller.loadOntology({
      source: { ...source, fallbackBaseIri: DOCUMENT_IRI },
    });
    expect(h.controller.getOriginalSources()).toMatchObject([
      { documentIri: null, available: true },
    ]);
    await expectClass(h, `${DOCUMENT_IRI}#${RELATIVE_NAME}`);
    expect(loadBytes).not.toHaveBeenCalled();

    await expect(
      h.callWebMcpTool("load_ontology", {
        source: { kind: "ontology-document-iri", documentIri: DOCUMENT_IRI },
      }),
    ).resolves.toMatchObject({ isSuccess: true });
    expect(loadBytes).toHaveBeenCalledTimes(1);
    expect(loadBytes.mock.calls[0][0]).toBe(DOCUMENT_IRI);
    expect(h.controller.getOriginalSources()).toMatchObject([
      { documentIri: DOCUMENT_IRI, available: true },
    ]);
    await expectClass(h, `${DOCUMENT_IRI}#${RELATIVE_NAME}`);
  } finally {
    h.controller.dispose();
  }
});
