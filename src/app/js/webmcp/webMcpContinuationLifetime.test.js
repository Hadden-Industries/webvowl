import { canonicalControllerHarness } from "../../test/canonicalControllerHarness.js";
import { registerWebMcpTools } from "./webMcpAdapter.js";

const documentIri = `https://example.test/ontology?fixture=${"x".repeat(1700)}`;
const classIri = "urn:paging:Paged1";
const annotation = "Plain synthetic ontology text. ".repeat(90);
const bytes = new TextEncoder().encode(`
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
<urn:paging> a owl:Ontology ; rdfs:comment "${annotation}" .
<${classIri}> a owl:Class ; rdfs:label "Paged 1" ; rdfs:comment "${annotation}" .
<urn:paging:Paged2> a owl:Class ; rdfs:label "Paged 2" .
<urn:paging:Paged3> a owl:Class ; rdfs:label "Paged 3" .
`);

async function fixture() {
  const h = await canonicalControllerHarness({
    resolver: {
      async loadBytes(documentIri) {
        return { documentIri, bytes };
      },
    },
  });
  await h.controller.loadOntology({
    source: { kind: "ontology-document-iri", documentIri, format: "turtle" },
  });
  return h;
}

async function register(controller) {
  const tools = new Map();
  const windowObject = {};
  windowObject.top = windowObject;
  const registration = registerWebMcpTools({
    controller,
    windowObject,
    documentObject: {
      modelContext: {
        registerTool({ name, execute }) {
          tools.set(name, execute);
        },
      },
    },
  });
  await registration.whenRegistered;
  expect(registration.isAvailable).toBe(true);
  return {
    dispose: () => registration.dispose(),
    call: (name, input) => tools.get(name)(input),
  };
}

const shareTool = "get_visualization_share_link";
const pagers = [
  {
    name: "get_ontology_summary",
    initial: { section: "ontologyHeader" },
    next: ({ continuation }) => ({ continuation }),
  },
  {
    name: "find_ontology_elements",
    initial: { query: "Paged", limit: 1, includeNeighborhood: false },
    next: ({ continuation }) => ({ continuation }),
  },
  {
    name: "get_ontology_element_details",
    initial: { reference: { kind: "class", iri: classIri } },
    next: ({ continuation, nextOffset, loadGeneration, language }) => ({
      continuation,
      offset: nextOffset,
      loadGeneration,
      language,
    }),
  },
  {
    name: shareTool,
    initial: {},
    next: ({ continuation }) => ({ continuation }),
  },
];

async function readPage(page, name, input) {
  const result = await page.call(name, input);
  expect(result).toMatchObject({ isSuccess: true });
  expect(JSON.stringify(result).length).toBeLessThanOrEqual(1500);
  return result.toolResult;
}

async function startPager(page, pager) {
  const first = await readPage(page, pager.name, pager.initial);
  expect(first.continuation).toBeTruthy();
  return { ...pager.initial, ...pager.next(first) };
}

async function expectExpired(page, pager, input) {
  expect(await page.call(pager.name, input)).toMatchObject({
    isSuccess: false,
    error: { code: "INVALID_TOOL_INPUT" },
  });
}

test("ordinary page disposal still cancels an admitted controller load", async () => {
  const h = await fixture();
  const page = await register(h.controller);
  const acceptedGeneration = h.controller.getState().loadGeneration;
  const gate = h.deferWorker("open-owl-model");
  const pending = page.call("load_ontology", {
    source: { kind: "ontology-document-iri", documentIri },
  });
  try {
    await Promise.race([
      gate.started.promise,
      pending.then(() => {
        throw new Error("The load settled before entering the worker.");
      }),
    ]);
    page.dispose();
    h.controller.dispose();
    gate.resolve();
    await expect(pending).resolves.toMatchObject({ isSuccess: false });
    expect(h.double.observe().disposed).toBe(true);
    expect(h.controller.getState().loadGeneration).toBe(acceptedGeneration);
  } finally {
    page.dispose();
    h.controller.dispose();
    gate.resolve();
    await pending;
  }
});

test("a fresh handle refuses every retired continuation after capturing its own first pages", async () => {
  const h = await fixture();
  const first = await register(h.controller);
  let next;
  try {
    const previous = new Map();
    for (const pager of pagers) {
      previous.set(pager.name, await startPager(first, pager));
    }
    const oldUrl = h.controller.getVisualizationShareLink().url;
    first.dispose();
    await h.controller.setVisualizationView({ zoomScale: 2 });
    expect(h.controller.getVisualizationShareLink().url).not.toBe(oldUrl);
    next = await register(h.controller);
    for (const pager of pagers) {
      const current = await startPager(next, pager);
      await expectExpired(next, pager, previous.get(pager.name));
      await readPage(next, pager.name, current);
      expect(
        await first.call(pager.name, previous.get(pager.name)),
      ).toMatchObject({
        isSuccess: false,
        error: { code: "TOOL_FAILED" },
      });
    }
  } finally {
    next?.dispose();
    first.dispose();
    h.controller.dispose();
  }
});

test("retains four share captures and reconstructs the original across view changes", async () => {
  const h = await fixture();
  const page = await register(h.controller);
  async function reconstruct(first) {
    let url = "";
    let part = first;
    for (let count = 0; count < 6; count++) {
      expect(part.offset).toBe(url.length);
      expect(part.urlFragment.length).toBeGreaterThan(0);
      url += part.urlFragment;
      if (part.continuation === null) {
        return url;
      }
      part = await readPage(page, shareTool, {
        continuation: part.continuation,
      });
    }
    throw new Error(
      "The controlled share capture did not reach a terminal page.",
    );
  }
  try {
    const before = h.controller.getVisualizationShareLink().url;
    const first = await readPage(page, shareTool, {});
    expect(first.continuation).toBeTruthy();
    for (const zoomScale of [2, 3, 4]) {
      await readPage(page, "set_visualization_view", { zoomScale });
      expect((await readPage(page, shareTool, {})).continuation).toBeTruthy();
    }
    expect(h.controller.getVisualizationShareLink().url).not.toBe(before);
    expect(await reconstruct(first)).toBe(before);
    await readPage(page, "set_visualization_view", { zoomScale: 2.5 });
    const latest = await readPage(page, shareTool, {});
    await expectExpired(page, pagers[3], { continuation: first.continuation });
    expect(await reconstruct(latest)).toBe(
      h.controller.getVisualizationShareLink().url,
    );
  } finally {
    page.dispose();
    h.controller.dispose();
  }
});

test.each(pagers.slice(0, 3))(
  "$name retains eight entries and expires them on a semantic revision",
  async (pager) => {
    const h = await fixture();
    const page = await register(h.controller);
    try {
      const peers = [];
      for (const other of pagers.filter(({ name }) => name !== pager.name)) {
        peers.push([other, await startPager(page, other)]);
      }
      const oldest = await startPager(page, pager);
      let newest;
      for (let index = 0; index < 7; index++) {
        newest = await startPager(page, pager);
      }
      const ninth = await readPage(page, pager.name, oldest);
      expect(ninth.continuation).toBeTruthy();
      await expectExpired(page, pager, oldest);
      for (const [other, input] of peers) {
        await readPage(page, other.name, input);
      }
      await readPage(page, pager.name, newest);

      const revisionBound = await startPager(page, pager);
      const { loadGeneration, documentRevision } = h.controller.getState();
      await h.controller.editOntologyMetadata({
        loadGeneration,
        documentRevision,
        changes: { version: "fixture revision" },
      });
      expect(h.controller.getState().documentRevision).toBe(
        documentRevision + 1,
      );
      await expectExpired(page, pager, revisionBound);
      await startPager(page, pager);
    } finally {
      page.dispose();
      h.controller.dispose();
    }
  },
);
