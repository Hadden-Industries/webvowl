import { Blob, Buffer, resolveObjectURL } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";
import { URL } from "node:url";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { jest } from "@jest/globals";
import { canonicalControllerHarness } from "../../test/canonicalControllerHarness.js";
import { createGraphLayoutSettler } from "../controller/graphLayoutSettler.js";
import { createSvgSerializer } from "../controller/svgSerializer.js";
import { createVisualizationArtifactService } from "../controller/visualizationArtifactService.js";
import { createVisualizationArtifactDownloadAdapter } from "../ui/visualizationArtifactDownloadAdapter.js";
import { createWebMcpToolDispatch } from "./webMcpToolContracts.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const SOURCE_URL = `https://example.test/ontology?fixture=${"a".repeat(1650)}&name=Drawing#source`;
const CLASS_IRI = "urn:artifact:Class";
const SOURCE_BYTES = new TextEncoder().encode(
  `Ontology(<urn:artifact:Ontology> Declaration(Class(<${CLASS_IRI}>)))`,
);

function parseXml(xml) {
  return new DOMParser({
    onError(_level, message) {
      throw new Error(message);
    },
  }).parseFromString(xml, "application/xml");
}

async function exportFixture({ hasEnded = true } = {}) {
  const page = parseXml(`<main>
    <a id="exportSvg" href="#"/><a id="exportJson" href="#"/>
    <a id="exportTurtle" href="#"/><a id="exportTex" href="#"/>
    <a id="exportOriginalSource" href="#"/><p id="artifactPublicationStatus"/>
  </main>`);
  const graph = parseXml(
    `<svg xmlns="${SVG_NAMESPACE}"><text>Fixture class</text></svg>`,
  );
  const downloadAdapter = createVisualizationArtifactDownloadAdapter({
    documentObject: page,
  });
  const publish = jest.fn(downloadAdapter.publishPageLocalArtifact);
  const objectUrlApi = {
    createObjectURL: jest.fn((blob) => URL.createObjectURL(blob)),
    revokeObjectURL: (objectUrl) => URL.revokeObjectURL(objectUrl),
  };
  const visualizationArtifactService = createVisualizationArtifactService({
    svgSerializer: createSvgSerializer({
      XMLSerializerConstructor: XMLSerializer,
      documentObject: graph,
      webVowlVersion: "qualification",
    }),
    webCrypto: webcrypto,
    BlobConstructor: Blob,
    objectUrlApi,
    visualizationArtifactPublicationPort: { publishPageLocalArtifact: publish },
  });
  let nowMs = 0;
  const { controller } = await canonicalControllerHarness({
    resolver: {
      async loadBytes(documentIri) {
        expect(documentIri).toBe(SOURCE_URL);
        return { documentIri, bytes: SOURCE_BYTES };
      },
    },
    // Node exercises the actual serializers after the renderer snapshot boundary.
    wrapRuntime: (runtime) => ({
      ...runtime,
      readGraphLayoutSnapshot: () => ({
        ...runtime.readGraphLayoutSnapshot(),
        hasEnded,
      }),
      createRenderedSvgSnapshot: ({ loadGeneration }) => ({
        loadGeneration,
        detachedSvgRoot: graph.documentElement.cloneNode(true),
        widthPx: 800,
        heightPx: 600,
      }),
      createRenderedDrawingSnapshot: ({ loadGeneration }) => ({
        loadGeneration,
        bounds: { leftPx: 0, topPx: 0, rightPx: 300, bottomPx: 200 },
        compactNotation: false,
        nodes: [
          {
            x: 10,
            y: 20,
            label: "Fixture class",
            vowlType: "owl:Class",
            widthPx: 100,
            backgroundColor: "#AACCFF",
            individualCount: 0,
            attributes: [],
            textColor: "",
            textLines: [],
          },
        ],
        propertyLabels: [],
        links: [],
      }),
    }),
    visualizationArtifactService,
    graphLayoutSettler: createGraphLayoutSettler({
      requestAnimationFrame: (callback) =>
        setImmediate(() => {
          nowMs += 1000;
          callback();
        }),
      cancelAnimationFrame: clearImmediate,
      nowMs: () => nowMs,
    }),
  });
  function dispose() {
    controller.dispose();
    downloadAdapter.dispose();
    for (const result of objectUrlApi.createObjectURL.mock.results) {
      // Also release test-owned URLs if a failed implementation leaked one.
      if (result.type === "return") {
        URL.revokeObjectURL(result.value);
      }
    }
  }
  try {
    const ready = await controller.loadOntology({
      source: { kind: "ontology-document-iri", documentIri: SOURCE_URL },
    });
    expect(ready).toMatchObject({
      status: "ready",
      loadGeneration: 2,
      source: { identity: SOURCE_URL },
    });
    return {
      ...createWebMcpToolDispatch({ webVowlController: controller }),
      controller,
      page,
      publish,
      objectUrlApi,
      elapsedMs: () => nowMs,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function toolMetadata(result, format) {
  expect(result).toMatchObject({
    isSuccess: true,
    toolResult: {
      operation: "export_visualization",
      format,
      isTruncated: false,
    },
  });
  const serialized = JSON.stringify(result);
  expect(serialized.length).toBeLessThanOrEqual(1500);
  expect(serialized).not.toContain("https://example.test/ontology");
  expect(serialized).not.toContain("blob:");
  expect(result.toolResult).not.toHaveProperty("source");
  expect(result.toolResult).not.toHaveProperty("viewRecipe");
  expect(result.toolResult).not.toHaveProperty("pageLocalArtifactId");
  return result.toolResult;
}

async function readArtifact(page, downloadId, metadata, filename, mediaType) {
  const link = page.getElementById(downloadId);
  expect(link.getAttribute("download")).toBe(filename);
  const blob = resolveObjectURL(link.getAttribute("href"));
  expect(blob).toBeInstanceOf(Blob);
  expect(blob.type).toBe(mediaType);
  const bytes = Buffer.from(await blob.arrayBuffer());
  expect(metadata).toMatchObject({
    filename,
    mediaType,
    loadGeneration: 2,
    byteLength: bytes.length,
    sha256Hex: createHash("sha256").update(bytes).digest("hex"),
  });
  return bytes;
}

test.each([
  [
    "omitted",
    {},
    "webvowl-visualization.svg",
    true,
    1000,
    "settled",
    "native-end",
  ],
  [
    "explicit",
    {
      format: "svg",
      filename: "../Drawing.svg.svg",
      settleTimeoutMs: 2000,
      onTimeout: "best-effort",
    },
    "Drawing.svg",
    false,
    2000,
    "best-effort",
    "timeout",
  ],
])(
  "a tool export with %s format publishes an SVG file",
  async (_case, input, filename, hasEnded, elapsedMs, status, reason) => {
    const fixture = await exportFixture({ hasEnded });
    try {
      const metadata = toolMetadata(
        await fixture.callWebMcpTool("export_visualization", input),
        "svg",
      );
      const bytes = await readArtifact(
        fixture.page,
        "exportSvg",
        metadata,
        filename,
        "image/svg+xml",
      );
      const document = parseXml(bytes.toString("utf8"));
      const root = document.documentElement;
      expect(root.localName).toBe("svg");
      expect(root.namespaceURI).toBe(SVG_NAMESPACE);
      expect(root.getAttribute("viewBox")).toBe("0 0 800 600");
      expect(root.getAttribute("width")).toBe("800");
      expect(root.getAttribute("height")).toBe("600");
      expect(
        root.getElementsByTagNameNS(SVG_NAMESPACE, "text")[0].textContent,
      ).toBe("Fixture class");
      expect(metadata).toMatchObject({
        viewportDimensions: { widthPx: 800, heightPx: 600 },
        layoutOutcome: { status, reason },
        pageLocalViewRecipeId: expect.any(String),
      });
      expect(fixture.elapsedMs()).toBe(elapsedMs);
      const recipe = JSON.parse(
        root.getElementsByTagNameNS(SVG_NAMESPACE, "metadata")[0].textContent,
      );
      expect(recipe).toMatchObject({
        pageLocalViewRecipeId: metadata.pageLocalViewRecipeId,
        loadGeneration: 2,
        source: { kind: "ontology-document-iri", identity: SOURCE_URL },
      });
    } finally {
      fixture.dispose();
    }
  },
);

test("direct no-format export saves VOWL JSON and each explicit tool format preserves its native output", async () => {
  const fixture = await exportFixture();
  const { controller, page, callWebMcpTool } = fixture;
  try {
    const direct = await controller.exportVisualization();
    expect(direct.format).toBe("vowl-json");
    const directBytes = await readArtifact(
      page,
      "exportJson",
      direct,
      "webvowl-visualization.vowl.json",
      "application/json",
    );
    const canonical = JSON.parse(directBytes.toString("utf8"));
    expect(canonical.profile).toBe(
      "https://haddenindustries.com/ontology/profiles/vowl/canonical/compatible-artifact/v1",
    );
    expect(canonical.structural.subjects).toContainEqual(
      expect.objectContaining({ iri: CLASS_IRI }),
    );

    const json = toolMetadata(
      await callWebMcpTool("export_visualization", {
        format: "vowl-json",
        filename: "../Saved.JSON",
      }),
      "vowl-json",
    );
    expect(
      await readArtifact(
        page,
        "exportJson",
        json,
        "Saved.vowl.json",
        "application/json",
      ),
    ).toEqual(directBytes);

    const turtle = toolMetadata(
      await callWebMcpTool("export_visualization", { format: "turtle" }),
      "turtle",
    );
    const turtleBytes = await readArtifact(
      page,
      "exportTurtle",
      turtle,
      "webvowl-visualization.ttl",
      "text/turtle",
    );
    expect(turtleBytes.toString("utf8")).toContain(`<${CLASS_IRI}>`);

    const latex = toolMetadata(
      await callWebMcpTool("export_visualization", { format: "latex" }),
      "latex",
    );
    const latexBytes = await readArtifact(
      page,
      "exportTex",
      latex,
      "webvowl-visualization.tex",
      "application/x-tex",
    );
    const latexText = latexBytes.toString("utf8");
    const [sourceComment] = latexText.split("\n", 1);
    const provenancePrefix = "% WebVOWL source: ";
    expect(sourceComment.startsWith(provenancePrefix)).toBe(true);
    expect(JSON.parse(sourceComment.slice(provenancePrefix.length))).toEqual({
      kind: "ontology-document-iri",
      identity: SOURCE_URL,
    });
    expect(latexText).toContain("\\begin{tikzpicture}");
    expect(latexText).toContain("{Fixture class}");

    await expect(
      callWebMcpTool("export_visualization", { format: "original-source" }),
    ).resolves.toMatchObject({
      isSuccess: false,
      error: { code: "INVALID_TOOL_INPUT" },
    });
    const [source] = controller.getOriginalSources();
    expect(source.available).toBe(true);
    const original = await controller.exportOriginalSource({
      documentId: source.documentId,
      filename: "input.ofn",
    });
    expect(original.format).toBe("original-source");
    expect(
      await readArtifact(
        page,
        "exportOriginalSource",
        original,
        "input.ofn",
        "application/octet-stream",
      ),
    ).toEqual(Buffer.from(SOURCE_BYTES));
  } finally {
    fixture.dispose();
  }
});

test("cancelled and refused replacements retain the latest successful download", async () => {
  const fixture = await exportFixture();
  const { page, callWebMcpTool, publish, objectUrlApi } = fixture;
  try {
    const input = { format: "svg" };
    expect(
      (await callWebMcpTool("export_visualization", input)).isSuccess,
    ).toBe(true);
    const link = page.getElementById("exportSvg");
    const previousUrl = link.getAttribute("href");
    const previousBlob = resolveObjectURL(previousUrl);
    expect(previousBlob).toBeInstanceOf(Blob);

    const owner = new AbortController();
    objectUrlApi.createObjectURL.mockImplementationOnce((blob) => {
      const objectUrl = URL.createObjectURL(blob);
      owner.abort();
      return objectUrl;
    });
    expect(
      (
        await callWebMcpTool("export_visualization", input, {
          signal: owner.signal,
        })
      ).isSuccess,
    ).toBe(false);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(
      resolveObjectURL(objectUrlApi.createObjectURL.mock.results[1].value),
    ).toBeUndefined();
    expect(link.getAttribute("href")).toBe(previousUrl);

    publish.mockImplementationOnce(() => {
      throw new Error("The local publication port refused the replacement.");
    });
    await expect(
      callWebMcpTool("export_visualization", input),
    ).resolves.toMatchObject({
      isSuccess: false,
      error: { code: "TOOL_FAILED" },
    });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(
      resolveObjectURL(objectUrlApi.createObjectURL.mock.results[2].value),
    ).toBeUndefined();
    expect(link.getAttribute("href")).toBe(previousUrl);
    expect(link.getAttribute("download")).toBe("webvowl-visualization.svg");
    expect(await resolveObjectURL(previousUrl).text()).toBe(
      await previousBlob.text(),
    );
  } finally {
    fixture.dispose();
  }
});
