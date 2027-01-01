import { jest } from "@jest/globals";
import { webcrypto } from "node:crypto";
import { ResourceLimitError } from "owlapi/io";
import { createCanonicalWebVowlController } from "./canonicalWebVowlController.js";
import { createCanonicalVowlDocumentSession } from "./canonicalVowlDocumentSession.js";
import { runCanonicalVowlOperation } from "./canonicalVowlWorkerOperations.js";
import { createCanonicalVowlSourceAcquisition } from "./canonicalVowlSourceAcquisition.js";
import {
  createVisualizationViewApplicationRequest,
  DEFAULT_VISUALIZATION_MODES,
  DEFAULT_FORCE_LAYOUT_DISTANCES,
} from "./renderedGraphRuntimeContracts.js";
import { WebVowlOperationError } from "./webVowlControllerContracts.js";
import { createWebMcpToolDispatch } from "../webmcp/webMcpToolContracts.js";
import { createVisualizationArtifactService } from "./visualizationArtifactService.js";
import { createCanonicalRenderedGraphRuntimeDouble } from "../../test/canonicalRenderedGraphRuntimeDouble.js";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("bounded import preparation completes before the model job starts", async () => {
  const h = setup();
  const gate = deferred();
  h.acquisition.createImportContext = () => ({
    prepare: () => gate.promise,
  });
  const loading = h.load("urn:prepared");
  try {
    for (let index = 0; index < 8; index++) {
      await Promise.resolve();
    }
    expect(h.controller.getState().status).toBe("loading");
    expect(h.controller.getState().loadProgress).toMatchObject({
      stage: "reading",
      receivedDocumentCount: 1,
    });
    expect(h.session.load).not.toHaveBeenCalled();
    gate.resolve();
    await loading;
    expect(h.session.load).toHaveBeenCalledTimes(1);
    expect(h.controller.getState().status).toBe("ready");
  } finally {
    gate.resolve();
    await loading.catch(() => {});
    h.controller.dispose();
  }
});

test("OWL mapping preference is captured before acquisition and an explicit option overrides it", async () => {
  let selected = "unambiguous";
  const h = setup({ readOwlMappingStrategy: () => selected });
  const gate = deferred();
  h.acquisition.remote.mockImplementationOnce(() => gate.promise);
  const pending = h.load("urn:mode");
  selected = "heuristic";
  gate.resolve({ operation: "open-owl-model", documentIri: "urn:mode" });
  await pending;
  expect(h.session.load.mock.calls[0][0].owlMappingStrategy).toBe(
    "unambiguous",
  );
  h.acquisition.remote.mockResolvedValueOnce({
    operation: "open-owl-model",
    documentIri: "urn:explicit",
  });
  await h.controller.loadOntology(
    { source: { kind: "ontology-document-iri", documentIri: "urn:explicit" } },
    { owlMappingStrategy: "unambiguous" },
  );
  expect(h.session.load.mock.calls[1][0].owlMappingStrategy).toBe(
    "unambiguous",
  );
  h.controller.dispose();
});

test("an invalid OWL mapping strategy does not acquire or retire the current document", async () => {
  const h = setup();
  await h.load("urn:accepted");
  const before = h.controller.getState();
  await expect(
    h.controller.loadOntology(
      { source: { kind: "ontology-document-iri", documentIri: "urn:invalid" } },
      { owlMappingStrategy: "unknown" },
    ),
  ).rejects.toThrow("OWL mapping strategy");
  expect(h.controller.getState()).toEqual(before);
  expect(h.acquisition.remote).toHaveBeenCalledTimes(1);
  h.controller.dispose();
});

function setup({ artifactService, ...dependencies } = {}) {
  let listener;
  let accepted;
  const runtime = {
    subscribeToRenderedGraphEvents(callback) {
      listener = callback;
      return () => {};
    },
    readVisualizationView: () => ({ language: "en" }),
    readVisualizationViewport: () => ({
      zoomScale: 1,
      translation: { xPx: 0, yPx: 0 },
    }),
    readGraphLayoutSnapshot: () => ({ isPaused: true }),
    dispose() {},
  };
  const session = {
    load: jest.fn(async () => {
      accepted = {
        loadGeneration: (accepted?.loadGeneration ?? 0) + 1,
        documentRevision: 0,
        inspection: { diagnostics: [] },
        nodesShown: { mode: "auto" },
        nodeCountStatus: {
          eligibleNodeCount: 0,
          shownNodeCount: 0,
          nodeRankingPolicyVersion: "connected-sqrt-display-v1",
        },
      };
      return accepted;
    }),
    selectNodes: () => ({
      hidden: [],
      nodeCountStatus: {
        eligibleNodeCount: 0,
        shownNodeCount: 0,
        nodeRankingPolicyVersion: "connected-sqrt-display-v1",
      },
    }),
    snapshot: () => accepted,
    identity: () => accepted,
    nodeCountStatus: () => accepted.nodeCountStatus,
    dispose() {},
    exportCanonicalArtifact: jest.fn(async () => ({ format: "vowl-json" })),
    exportTurtleArtifact: jest.fn(async () => ({ format: "turtle" })),
    exportOriginalSourceArtifact: jest.fn(async () => ({ format: "original" })),
  };
  const acquisition = {
    remote: jest.fn(async (documentIri) => ({ documentIri })),
    resolveImport() {},
  };
  const artifacts = artifactService ?? { dispose() {} };
  const controller = createCanonicalWebVowlController({
    renderedGraphRuntime: runtime,
    documentSession: session,
    sourceAcquisition: acquisition,
    visualizationArtifactService: artifacts,
    ...dependencies,
  });
  const load = (documentIri) =>
    controller.loadOntology({
      source: { kind: "ontology-document-iri", documentIri },
    });
  return {
    controller,
    load,
    acquisition,
    session,
    artifacts,
    runtime,
    emit: (event) => listener(event),
  };
}

test.each(["ready", "failed"])(
  "ordering that finishes before IRI-load publication does not leave the node controls preparing (%s)",
  async (orderingStatus) => {
    const { runtime } = createCanonicalRenderedGraphRuntimeDouble();
    const session = createCanonicalVowlDocumentSession({
      workerClient: {
        async run(request, context) {
          // Exercise the real package operation across its plain DTO boundary;
          // control only when the worker's second, ordering result arrives.
          const received = JSON.parse(
            JSON.stringify({ ...request, bytes: undefined }),
          );
          received.bytes = new Uint8Array(request.bytes);
          const result = await runCanonicalVowlOperation(
            received,
            undefined,
            context,
          );
          const ordering = deferred();
          return {
            ...result,
            loadGeneration: context.loadGeneration,
            baseRevision: context.baseRevision,
            displayOrderKeys: undefined,
            nodeOrdering: {
              ready: ordering.promise,
              start() {
                if (orderingStatus === "failed") {
                  ordering.reject(new Error("Ordering failed."));
                } else {
                  ordering.resolve({
                    displayOrderKeys: result.displayOrderKeys,
                  });
                }
              },
            },
          };
        },
        dispose() {},
      },
    });
    const controller = createCanonicalWebVowlController({
      renderedGraphRuntime: runtime,
      documentSession: session,
      visualizationArtifactService: { dispose() {} },
      sourceAcquisition: {
        async remote(documentIri) {
          return {
            operation: "open-owl-model",
            documentIri,
            mediaType: "text/owl-functional",
            bytes: new TextEncoder().encode(
              `Ontology(<${documentIri}> Declaration(Class(<urn:A>)) Declaration(Class(<urn:B>)) SubClassOf(<urn:A> <urn:B>))`,
            ),
          };
        },
      },
    });
    const published = [];
    controller.subscribeToState((state) => {
      if (state.status === "ready") {
        published.push(state.nodeCountStatus);
      }
    });
    try {
      await controller.loadOntology({
        source: {
          kind: "ontology-document-iri",
          documentIri: "https://example.test/ontology",
        },
      });
      // The session has finished before the controller accepts the first load.
      expect(session.nodeCountStatus().orderingStatus).toBe(orderingStatus);
      expect(published).toEqual([session.nodeCountStatus()]);
      expect(controller.getState().nodeCountStatus.orderingStatus).toBe(
        orderingStatus,
      );
    } finally {
      controller.dispose();
    }
  },
);

test("loading reports received documents and drawing milestones, then retires its progress callbacks", async () => {
  const h = setup();
  const updates = [];
  h.controller.subscribeToState((state) => updates.push(state.loadProgress));
  h.acquisition.remote.mockResolvedValueOnce({
    documentIri: "urn:root",
    bytes: new Uint8Array([1, 2]),
  });
  h.acquisition.resolveImport = async () => ({
    documentIri: "urn:import",
    bytes: new Uint8Array([3, 4, 5]),
  });
  const accept = h.session.load.getMockImplementation();
  h.session.load.mockImplementationOnce(async (request, options) => {
    expect(h.controller.getState().loadProgress.stage).toBe("reading");
    await options.resolveImport("urn:import", {});
    await options.resolveImport("urn:import", {});
    options.onDrawingPrepared({
      drawingNodeCount: 50,
      drawingRelationshipCount: 63,
    });
    return accept(request, options);
  });
  try {
    await h.load("urn:root");
    expect(updates.filter(Boolean).map((value) => value.stage)).toEqual(
      expect.arrayContaining(["source", "reading", "drawing"]),
    );
    expect(updates.filter(Boolean).at(-1)).toMatchObject({
      receivedDocumentCount: 2,
      receivedByteCount: 5,
      drawingNodeCount: 50,
      drawingRelationshipCount: 63,
    });
    expect(h.controller.getState().loadProgress).toBeNull();
    const oldDrawing = h.session.load.mock.calls[0][1].onDrawingPrepared;
    const gate = deferred();
    h.acquisition.remote.mockImplementationOnce(() => gate.promise);
    const newer = h.load("urn:new");
    const current = h.controller.getState().loadProgress;
    oldDrawing({ drawingNodeCount: 999, drawingRelationshipCount: 999 });
    expect(h.controller.getState().loadProgress).toBe(current);
    expect(current).toMatchObject({
      requestId: 2,
      sourceLabel: "urn:new",
      stage: "source",
    });
    gate.resolve({ documentIri: "urn:new", bytes: new Uint8Array([6]) });
    await newer;
  } finally {
    h.controller.dispose();
  }
});

test("cancelling a replacement aborts acquisition and restores the accepted graph and controls", async () => {
  const h = setup();
  try {
    await h.load("urn:accepted");
    const before = h.controller.getState();
    h.acquisition.remote.mockImplementationOnce(
      (_iri, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const replacement = h.load("urn:cancel");
    expect(h.controller.getState().loadProgress.sourceLabel).toBe("urn:cancel");
    const dispatch = createWebMcpToolDispatch({
      webVowlController: h.controller,
    });
    await expect(
      dispatch.callWebMcpTool("cancel_ontology_load", { source: "other" }),
    ).resolves.toMatchObject({ isSuccess: false });
    await expect(
      dispatch.callWebMcpTool("cancel_ontology_load", {}),
    ).resolves.toMatchObject({
      isSuccess: true,
      toolResult: { isCancellationRequested: true },
    });
    await expect(replacement).rejects.toMatchObject({ name: "AbortError" });
    expect(h.controller.getState()).toEqual(before);
    expect(h.controller.cancelOntologyLoad()).toEqual({
      isCancellationRequested: false,
    });
    expect(h.controller.getState()).toEqual(before);
  } finally {
    h.controller.dispose();
  }
});

test("background ordering updates only its current document and count commands share the readiness guard", async () => {
  const { controller, session, load } = setup();
  await load("urn:first");
  const callback = session.load.mock.calls[0][1].onNodeOrdering;
  const status = {
    ...controller.getState().nodeCountStatus,
    orderingStatus: "preparing",
  };
  callback({ loadGeneration: 1, documentRevision: 0, nodeCountStatus: status });
  expect(controller.getState().nodeCountStatus.orderingStatus).toBe(
    "preparing",
  );
  session.assertNodeOrderingReady = () => {
    throw new WebVowlOperationError({
      code: "NODE_ORDERING_PENDING",
      message: "Wait for node count preparation to finish.",
      isRetryable: true,
    });
  };
  expect(() =>
    controller.stageNodeCountAdjustment({ mode: "exact", requestedCount: 51 }),
  ).toThrow(expect.objectContaining({ code: "NODE_ORDERING_PENDING" }));
  await expect(
    controller.setVisualizationView({ nodesShown: { mode: "all" } }),
  ).rejects.toMatchObject({ code: "NODE_ORDERING_PENDING" });
  const dispatch = createWebMcpToolDispatch({ webVowlController: controller });
  expect(
    await dispatch.callWebMcpTool("get_visualization_state", {}),
  ).toMatchObject({
    isSuccess: true,
    toolResult: { nodeCountStatus: { orderingStatus: "preparing" } },
  });
  expect(
    await dispatch.callWebMcpTool("set_visualization_view", {
      nodesShown: { mode: "all" },
    }),
  ).toMatchObject({
    isSuccess: false,
    error: { code: "NODE_ORDERING_PENDING", isRetryable: true },
  });
  session.assertNodeOrderingReady = () => {
    throw new WebVowlOperationError({
      code: "NODE_ORDERING_UNAVAILABLE",
      message: "Node count preparation failed. Reload the ontology to retry.",
    });
  };
  expect(
    await dispatch.callWebMcpTool("set_visualization_view", {
      nodesShown: { mode: "all" },
    }),
  ).toMatchObject({
    isSuccess: false,
    error: { code: "NODE_ORDERING_UNAVAILABLE", isRetryable: false },
  });
  callback({
    loadGeneration: 1,
    documentRevision: 0,
    nodeCountStatus: { ...status, orderingStatus: "ready" },
  });
  expect(controller.getState().nodeCountStatus.orderingStatus).toBe("ready");
  await load("urn:second");
  callback({ loadGeneration: 1, documentRevision: 0, nodeCountStatus: status });
  expect(controller.getState().loadGeneration).toBe(2);
  expect(controller.getState().nodeCountStatus.orderingStatus).toBeUndefined();
  controller.dispose();
});

test("visualization mode events preserve node-count intent for UI subscribers", async () => {
  const { controller, load, emit } = setup();
  await load("https://example.test/ontology");
  const modes = [];
  controller.subscribeToState((state) =>
    modes.push(state.view.nodesShown.mode),
  );
  expect(() =>
    emit({
      kind: "visualization-view-changed",
      loadGeneration: controller.getState().loadGeneration,
      payload: {
        appliedVisualizationView: {
          language: "en",
          modes: { colorExternalsMode: "gradient" },
        },
      },
    }),
  ).not.toThrow();
  expect(modes).toEqual(["auto"]);
  expect(controller.getState().view).toMatchObject({
    nodesShown: { mode: "auto" },
    modes: { colorExternalsMode: "gradient" },
  });
  controller.dispose();
});

test("layout ticks publish controller state only when its status changes", async () => {
  const { controller, load, emit } = setup();
  await load("https://example.test/ontology");
  const states = [];
  controller.subscribeToState((state, fields) =>
    states.push({ state, fields }),
  );
  const tick = (forceAlpha, isPaused = false, hasEnded = false) =>
    emit({
      kind: "graph-layout-state-changed",
      loadGeneration: controller.getState().loadGeneration,
      payload: { forceAlpha, isPaused, hasEnded },
    });
  tick(0.1);
  const active = controller.getState();
  tick(0.09);
  tick(0.08);
  expect(controller.getState()).toBe(active);
  expect(states).toHaveLength(1);
  tick(0.08, true);
  tick(0.08, true);
  tick(0.1);
  tick(0, false, true);
  tick(0, false, true);
  expect(states.map(({ state }) => state.layout.status)).toEqual([
    "relaxing",
    "paused",
    "relaxing",
    "settled",
  ]);
  expect(
    states.every(
      ({ state, fields }) =>
        Object.isFrozen(state) && fields.includes("layout"),
    ),
  ).toBe(true);
  controller.dispose();
});

test("occurrence geometry is current, isolated from state and semantic exports, and released on disposal", async () => {
  const { controller, load, emit, runtime, session } = setup();
  await load("https://example.test/ontology");
  const accepted = controller.getState();
  const value = {
    loadGeneration: accepted.loadGeneration,
    documentRevision: accepted.documentRevision,
    reference: {
      loadGeneration: accepted.loadGeneration,
      occurrenceId: "occurrence-1",
    },
    coordinateSpace: "graph-viewport-css-pixels",
    xPx: 40,
    yPx: 50,
    widthPx: 60,
    heightPx: 60,
    shape: "ellipse",
    occurrenceCount: 2,
  };
  runtime.readSelectedOccurrenceObservation = () => value;
  const observed = [];
  const failed = jest.fn(() => {
    throw new Error("consumer failed");
  });
  controller.subscribeToSelectedVisualizationOccurrence(failed);
  const unsubscribe = controller.subscribeToSelectedVisualizationOccurrence(
    (item) => observed.push(item),
  );
  const send = (observation, loadGeneration = accepted.loadGeneration) =>
    emit({
      kind: "selected-occurrence-geometry-changed",
      loadGeneration,
      payload: { observation },
    });
  send(value);
  send({ ...value, documentRevision: accepted.documentRevision + 1 });
  send(value, accepted.loadGeneration + 1);
  send({ ...value, xPx: 41 });
  expect(observed).toHaveLength(2);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(controller.getState()).toBe(accepted);
  expect(controller.getSelectedVisualizationOccurrence()).toBe(value);
  expect(session.exportCanonicalArtifact).not.toHaveBeenCalled();
  runtime.readSelectedOccurrenceObservation = () => ({
    ...value,
    documentRevision: 1,
  });
  expect(controller.getSelectedVisualizationOccurrence()).toBeNull();
  unsubscribe();
  send(null);
  expect(observed).toHaveLength(2);
  controller.dispose();
  send(value);
  expect(observed).toHaveLength(2);
  expect(() => controller.getSelectedVisualizationOccurrence()).toThrow();
});

test("the candidate controller preserves selection through rename and focuses newly revealed elements", async () => {
  const { runtime, artifacts } = setup();
  let emit;
  runtime.subscribeToRenderedGraphEvents = (callback) => {
    emit = callback;
    return () => {};
  };
  let drawing;
  runtime.replaceCanonicalDrawing = async (request) => {
    drawing = request;
  };
  runtime.clearRenderedGraph = () => {};
  let pendingEditGate;
  const session = createCanonicalVowlDocumentSession({
    workerClient: {
      async run(request, context) {
        if (request.operation === "edit-model" && pendingEditGate) {
          await pendingEditGate.promise;
        }
        const received = JSON.parse(
          JSON.stringify({ ...request, bytes: undefined }),
        );
        if (request.bytes) {
          received.bytes = new Uint8Array(request.bytes);
        }
        if (request.checkpoint?.source) {
          received.checkpoint.source.sources =
            request.checkpoint.source.sources.map(({ document, bytes }) => ({
              document,
              bytes: new Uint8Array(bytes),
            }));
        }
        const result = await runCanonicalVowlOperation(
          received,
          undefined,
          context,
        );
        return {
          ...result,
          loadGeneration: context.loadGeneration,
          baseRevision: context.baseRevision,
        };
      },
      dispose() {},
    },
  });
  const controller = createCanonicalWebVowlController({
    renderedGraphRuntime: runtime,
    visualizationArtifactService: artifacts,
    documentSession: session,
    sourceAcquisition: createCanonicalVowlSourceAcquisition(),
  });
  runtime.applyCanonicalDrawingRevision = (request) => {
    drawing = request;
  };
  runtime.readCanonicalDrawingState = () => {
    return {
      loadGeneration: drawing.loadGeneration,
      documentRevision: drawing.documentRevision,
      placements: [...drawing.drawing.nodes, ...drawing.drawing.labels].map(
        ({ occurrence, position, pinned }) => ({
          occurrence,
          position,
          pinned,
        }),
      ),
      camera: drawing.drawing.camera,
    };
  };
  runtime.readVisibleRenderedGraphSnapshot = () => ({
    loadGeneration: session.snapshot().loadGeneration,
    visibleElementReferences: drawing.drawing.applicationBindings
      .filter(({ occurrence }) =>
        drawing.drawing.nodes.some(
          (node) => node.occurrence === occurrence && !node.hidden,
        ),
      )
      .flatMap(({ semanticReferences }) => semanticReferences),
    visibleRelationshipReferences: [],
  });
  let focus = [];
  runtime.readVisualizationView = () => ({ language: "en", focus });
  runtime.setVisualizationFocus = jest.fn((request) => {
    focus = [...request.focus];
  });
  runtime.applyVisualizationView = jest.fn(async (request) => {
    createVisualizationViewApplicationRequest(request);
    if (request.focus !== undefined) {
      focus = [...request.focus];
    }
  });
  runtime.resizeVisualizationViewport = jest.fn();
  controller.resizeVisualizationViewport({
    widthPx: 800,
    heightPx: 600,
    occludedLeftWidthPx: 0,
    isTouchDevice: false,
  });
  await controller.loadOntology({
    source: {
      kind: "ontology-text",
      text: "Ontology(<urn:test> Declaration(Class(<urn:Class>)))",
      documentIri: "urn:input",
      format: "functional",
      displayName: "input.ofn",
    },
  });
  expect(controller.getState()).toMatchObject({
    status: "ready",
    loadGeneration: 1,
    documentRevision: 0,
  });
  expect(drawing.drawing.nodes).toHaveLength(1);
  expect(drawing.drawing.camera.center).toEqual({ x: 400, y: 300 });
  const initialPosition = drawing.drawing.nodes[0].position;
  expect(Number.isFinite(initialPosition.x)).toBe(true);
  expect(Number.isFinite(initialPosition.y)).toBe(true);
  expect(
    Math.hypot(initialPosition.x - 400, initialPosition.y - 300),
  ).toBeLessThan(10);
  expect(controller.getOntologyEditorView().metadata).toBeDefined();
  expect(controller.resolveOntologyEditorIri("urn:Class")).toBe("urn:Class");
  const reference =
    session.inspectOntology().classRecords[0].ontologyElementReference;
  const target = session.target(
    session.snapshot().inspection.records.roles[0].id,
  );
  emit({
    kind: "rendered-element-selection-changed",
    loadGeneration: 1,
    payload: { selectedOntologyElementReferences: [reference] },
  });
  emit({
    kind: "document-record-selection-changed",
    loadGeneration: 1,
    payload: { recordTarget: target },
  });
  pendingEditGate = deferred();
  const pendingEdit = controller.editOntologyRecord({
    loadGeneration: 1,
    documentRevision: 0,
    recordTarget: target,
    changes: { iri: "urn:Renamed" },
  });
  const editingScene = session.scene().snapshot();
  await expect(
    controller.revealOntologyNeighborhood({
      ontologyElementReferences: [reference],
    }),
  ).rejects.toMatchObject({ code: "VIEW_REJECTED" });
  expect(session.scene().snapshot()).toEqual(editingScene);
  expect(session.hasNeighborhood()).toBe(false);
  pendingEditGate.resolve();
  await pendingEdit;
  pendingEditGate = undefined;
  expect(controller.getState().selection).toEqual([
    { ...reference, iri: "urn:Renamed" },
  ]);
  expect(controller.getState().selectedDocumentRecord).toEqual(target);
  await controller.setVisualizationView({
    nodesShown: { mode: "exact", requestedCount: 0 },
  });
  expect(
    runtime.readVisibleRenderedGraphSnapshot().visibleElementReferences,
  ).toEqual([]);
  const renamed = controller.getState().selection[0];
  const ordinary = session.scene().snapshot();
  const ordinaryCapture = await session.capture();
  expect(
    await controller.revealOntologyNeighborhood({
      ontologyElementReferences: [renamed],
    }),
  ).toMatchObject({ status: "revealed", counts: { nodes: 1 } });
  expect(session.hasNeighborhood()).toBe(true);
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 0,
  });
  expect(await session.capture()).toEqual(ordinaryCapture);
  await controller.setVisualizationView({ focus: [] });
  expect(session.hasNeighborhood()).toBe(false);
  expect(session.scene().snapshot()).toEqual(ordinary);
  runtime.applyVisualizationView.mockImplementationOnce(async (request) => {
    focus = [...request.focus];
    throw new Error("neighborhood paint rejected");
  });
  await expect(
    controller.revealOntologyNeighborhood({
      ontologyElementReferences: [renamed],
    }),
  ).rejects.toThrow("neighborhood paint rejected");
  expect(session.scene().snapshot()).toEqual(ordinary);
  expect(focus).toEqual([]);
  await controller.revealOntologyNeighborhood({
    ontologyElementReferences: [renamed],
  });
  expect(focus).toEqual([renamed]);
  await controller.setVisualizationModes({ compactNotation: true });
  expect(focus).toEqual([]);
  expect(session.hasNeighborhood()).toBe(false);
  await controller.setVisualizationModes({ compactNotation: false });
  const neighborhoodGate = deferred();
  runtime.applyVisualizationView.mockImplementationOnce(
    () => neighborhoodGate.promise,
  );
  const supersededNeighborhood = controller.revealOntologyNeighborhood({
    ontologyElementReferences: [renamed],
  });
  const supersededNeighborhoodRejected = expect(
    supersededNeighborhood,
  ).rejects.toMatchObject({ name: "AbortError" });
  await controller.clearOntologyNeighborhood();
  neighborhoodGate.resolve();
  await supersededNeighborhoodRejected;
  expect(session.scene().snapshot()).toEqual(ordinary);
  expect(session.hasNeighborhood()).toBe(false);
  expect(controller.getOntologyElementRevealPlan([renamed])).toEqual({
    canReveal: true,
    requestedCount: 1,
  });
  await controller.revealOntologyElements({
    ontologyElementReferences: [renamed],
  });
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 1,
  });
  await controller.setVisualizationView({
    nodesShown: { mode: "all" },
    focus: [renamed],
  });
  expect(runtime.applyVisualizationView).toHaveBeenLastCalledWith(
    expect.objectContaining({ focus: [renamed] }),
    { signal: expect.any(AbortSignal) },
  );
  const retainedScene = session.scene().snapshot();
  runtime.applyVisualizationView.mockRejectedValueOnce(
    new Error("paint rejected"),
  );
  await expect(
    controller.setVisualizationView({
      nodesShown: { mode: "exact", requestedCount: 0 },
    }),
  ).rejects.toThrow("paint rejected");
  expect(controller.getState().view.nodesShown).toEqual({ mode: "all" });
  expect(session.scene().snapshot()).toEqual(retainedScene);
  const gate = deferred();
  runtime.applyVisualizationView.mockImplementationOnce(() => gate.promise);
  const obsolete = controller.setVisualizationView({
    nodesShown: { mode: "exact", requestedCount: 0 },
  });
  const rejected = expect(obsolete).rejects.toMatchObject({
    name: "AbortError",
  });
  await controller.setVisualizationView({ nodesShown: { mode: "all" } });
  gate.resolve();
  await rejected;
  expect(controller.getState().nodeCountStatus.shownNodeCount).toBe(1);
  const invalidGate = deferred();
  let validSignal;
  runtime.applyVisualizationView.mockImplementationOnce(
    (_request, { signal }) => {
      validSignal = signal;
      return invalidGate.promise;
    },
  );
  const validView = controller.setVisualizationView({
    nodesShown: { mode: "all" },
  });
  const validDrawing = runtime.applyCanonicalDrawingRevision;
  runtime.applyCanonicalDrawingRevision = () => {
    throw new Error("drawing rejected");
  };
  await expect(
    controller.setVisualizationView({
      nodesShown: { mode: "exact", requestedCount: 0 },
    }),
  ).rejects.toThrow("drawing rejected");
  runtime.applyCanonicalDrawingRevision = validDrawing;
  expect(validSignal.aborted).toBe(false);
  invalidGate.resolve();
  await validView;
  const editGate = deferred();
  runtime.applyVisualizationView.mockImplementationOnce(() => editGate.promise);
  const beforeEditView = controller.setVisualizationView({
    nodesShown: { mode: "exact", requestedCount: 0 },
  });
  const editViewRejected =
    expect(beforeEditView).rejects.toThrow("old paint rejected");
  await controller.editOntologyRecord({
    loadGeneration: 1,
    recordTarget: target,
    changes: { iri: "urn:EditedWhilePainting" },
  });
  const editedScene = session.scene().snapshot();
  editGate.reject(new Error("old paint rejected"));
  await editViewRejected;
  expect(session.scene().snapshot()).toEqual(editedScene);
  expect(controller.getState().nodeCountStatus.shownNodeCount).toBe(0);
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 0,
  });
  const applyDrawing = runtime.applyCanonicalDrawingRevision;
  const resetGate = deferred();
  let precedingResetSignal;
  runtime.applyVisualizationView.mockImplementationOnce(
    (_request, { signal }) => {
      precedingResetSignal = signal;
      return resetGate.promise;
    },
  );
  const precedingResetView = controller.setVisualizationView({ focus: [] });
  runtime.applyCanonicalDrawingRevision = () => {
    throw new Error("reset scene rejected");
  };
  await expect(controller.resetVisualization()).rejects.toThrow(
    "reset scene rejected",
  );
  expect(precedingResetSignal.aborted).toBe(false);
  runtime.applyCanonicalDrawingRevision = applyDrawing;
  resetGate.resolve();
  await precedingResetView;
  expect(session.scene().snapshot()).toEqual(editedScene);
  expect(controller.getState().nodeCountStatus.shownNodeCount).toBe(0);
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 0,
  });
  await controller.loadOntology({
    source: {
      kind: "ontology-text",
      documentIri: "urn:datatypes",
      format: "functional",
      text: `Ontology(<urn:datatypes>
      Declaration(DataProperty(<urn:p>)) Declaration(DataProperty(<urn:q>))
      DataPropertyRange(<urn:p> <http://www.w3.org/2001/XMLSchema#string>)
      DataPropertyRange(<urn:q> <http://www.w3.org/2001/XMLSchema#string>))`,
    },
  });
  const beforeDatatype = session.snapshot();
  await controller.setVisualizationView({
    nodesShown: { mode: "exact", requestedCount: 0 },
  });
  const eligible = session.selectNodes(
    controller.getState().view.filters,
    { mode: "all" },
    [],
  ).rankedNodeOccurrenceIds;
  const datatypeNodes = beforeDatatype.inspection.occurrences.filter(
    ({ kind }) => kind === "datatype-node",
  );
  const datatypeRanks = datatypeNodes.map(({ id }) => eligible.indexOf(id) + 1);
  const repeatedDatatype = {
    kind: "datatype",
    roleKind: "datatype",
    iri: "http://www.w3.org/2001/XMLSchema#string",
  };
  expect(datatypeRanks.length).toBeGreaterThan(1);
  expect(
    controller.getOntologyElementRevealPlan([repeatedDatatype]).requestedCount,
  ).toBe(Math.min(...datatypeRanks));
  const property = {
    kind: "property",
    iri: "urn:p",
    roleKind: "data-property",
  };
  const pSubject = beforeDatatype.inspection.records.subjects.find(
    ({ iri }) => iri === "urn:p",
  );
  const pRole = beforeDatatype.inspection.records.roles.find(
    ({ subject }) => subject === pSubject.id,
  );
  const pEdge = beforeDatatype.inspection.occurrences.find((row) =>
    row.properties?.includes(pRole.id),
  );
  const propertyCount = Math.max(
    eligible.indexOf(pEdge.from) + 1,
    eligible.indexOf(pEdge.to) + 1,
  );
  expect(controller.getOntologyElementRevealPlan([property])).toEqual({
    canReveal: true,
    requestedCount: propertyCount,
  });
  const selectionMetric = performance
    .getEntriesByName("webvowl.node-selection")
    .at(-1);
  expect(
    controller.getOntologyElementRevealPlan([property]).requestedCount,
  ).toBe(propertyCount);
  expect(performance.getEntriesByName("webvowl.node-selection").at(-1)).toBe(
    selectionMetric,
  );
  await controller.revealOntologyElements({
    ontologyElementReferences: [property],
  });
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: propertyCount,
  });
  await controller.setVisualizationView({ filters: { datatypes: "hide" } });
  expect(controller.getOntologyElementRevealPlan([property]).canReveal).toBe(
    false,
  );
  await controller.setVisualizationView({ filters: { datatypes: "show" } });
  await controller.setVisualizationView({
    nodesShown: { mode: "exact", requestedCount: 100 },
  });
  await controller.setVisualizationView({ filters: { datatypes: "hide" } });
  expect(controller.getState().nodeCountStatus).toMatchObject({
    eligibleNodeCount: beforeDatatype.inspection.occurrences.filter(
      ({ kind }) => kind === "class-node",
    ).length,
    shownNodeCount: beforeDatatype.inspection.occurrences.filter(
      ({ kind }) => kind === "class-node",
    ).length,
  });
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 100,
  });
  const datatypeRef = {
    kind: "datatype",
    iri: "http://www.w3.org/2001/XMLSchema#string",
  };
  expect(controller.getOntologyElementRevealPlan([datatypeRef]).canReveal).toBe(
    false,
  );
  await controller.setVisualizationView({ filters: { datatypes: "show" } });
  expect(controller.getState().nodeCountStatus).toMatchObject({
    eligibleNodeCount: beforeDatatype.inspection.occurrences.filter(
      ({ kind }) => ["class-node", "datatype-node"].includes(kind),
    ).length,
    shownNodeCount: beforeDatatype.inspection.occurrences.filter(({ kind }) =>
      ["class-node", "datatype-node"].includes(kind),
    ).length,
  });
  expect(controller.getState().view.nodesShown).toEqual({
    mode: "exact",
    requestedCount: 100,
  });
  const roleForIri = (inspection, iri) => {
    const subject = inspection.records.subjects.find(
      (record) => record.iri === iri,
    );
    return inspection.records.roles.find(
      (record) => record.subject === subject?.id,
    )?.id;
  };
  const datatypeTarget = session.target(
    roleForIri(
      beforeDatatype.inspection,
      "http://www.w3.org/2001/XMLSchema#string",
    ),
  );
  const datatypeRequest = {
    loadGeneration: beforeDatatype.loadGeneration,
    recordTarget: datatypeTarget,
    changes: { datatypeName: "xsd:integer" },
  };
  await expect(controller.editOntologyRecord(datatypeRequest)).rejects.toThrow(
    /datatype context/,
  );
  const selectedOccurrence = beforeDatatype.inspection.occurrences.find(
    (entry) =>
      entry.kind === "datatype-node" &&
      entry.context.properties.includes(
        roleForIri(beforeDatatype.inspection, "urn:p"),
      ),
  );
  const binding = drawing.drawing.applicationBindings.find(
    (entry) => entry.occurrence === selectedOccurrence.id,
  );
  emit({
    kind: "document-record-selection-changed",
    loadGeneration: beforeDatatype.loadGeneration,
    payload: {
      recordTarget: datatypeTarget,
      occurrence: binding.runtimeReference,
    },
  });
  await expect(
    controller.loadOntology({ source: { kind: "unsupported" } }),
  ).rejects.toThrow();
  await expect(
    controller.loadOntology(
      { source: { kind: "ontology-text", text: "invalid" } },
      { signal: AbortSignal.abort() },
    ),
  ).rejects.toThrow();
  await controller.editOntologyRecord(datatypeRequest);
  const afterDatatype = session.snapshot().inspection;
  for (const [property, datatype] of [
    ["urn:p", "integer"],
    ["urn:q", "string"],
  ]) {
    expect(afterDatatype.records.constructs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "data-range",
          property: roleForIri(afterDatatype, property),
          target: roleForIri(
            afterDatatype,
            `http://www.w3.org/2001/XMLSchema#${datatype}`,
          ),
        }),
      ]),
    );
  }
  controller.dispose();
});

test("a failed replacement of a pending load restores the last accepted document", async () => {
  const { controller, load, acquisition, session } = setup();
  await load("urn:accepted");
  const pending = deferred();
  acquisition.remote.mockImplementationOnce(() => pending.promise);
  const superseded = load("urn:pending");
  const failure = expect(superseded).rejects.toThrow();
  acquisition.remote.mockRejectedValueOnce(new Error("offline"));
  await expect(load("urn:failed")).rejects.toThrow("offline");
  expect(controller.getState()).toMatchObject({
    status: "error",
    loadGeneration: 1,
    source: { identity: "urn:accepted" },
    error: { code: "LOAD_FAILED" },
  });
  pending.resolve({ documentIri: "urn:pending" });
  await failure;
  expect(session.load).toHaveBeenCalledTimes(1);
  expect(controller.getState().source.identity).toBe("urn:accepted");
});

test("failed initial overlapping loads report an error, never a stranded loading state", async () => {
  const { controller, load, acquisition } = setup();
  const pending = deferred();
  acquisition.remote.mockImplementationOnce(() => pending.promise);
  const first = load("urn:first");
  const failure = expect(first).rejects.toThrow();
  acquisition.remote.mockRejectedValueOnce(new Error("offline"));
  await expect(load("urn:second")).rejects.toThrow("offline");
  expect(controller.getState().status).toBe("error");
  pending.resolve({});
  await failure;
});

test("semantic exports delegate to the accepted session without a legacy model", async () => {
  const { controller, load, session, artifacts, runtime } = setup();
  await load("urn:accepted");
  await controller.exportVisualization({
    format: "turtle",
    filename: "current",
  });
  expect(session.exportTurtleArtifact).toHaveBeenCalledWith(
    expect.objectContaining({
      filename: "current",
      artifactService: artifacts,
      renderedGraphRuntime: runtime,
      source: { kind: "ontology-document-iri", identity: "urn:accepted" },
    }),
  );
  await controller.exportVisualization();
  expect(session.exportCanonicalArtifact).toHaveBeenCalledTimes(1);
  await controller.exportOriginalSource({
    documentId: "source-1",
    filename: "original.owl",
  });
  expect(session.exportOriginalSourceArtifact).toHaveBeenCalledWith(
    expect.objectContaining({
      documentId: "source-1",
      filename: "original.owl",
    }),
  );
});

test("archived-source status remains in UI state while exports retain only source provenance", async () => {
  const serializeRenderedSvgSnapshot = jest.fn(() => "<svg/>");
  const artifacts = createVisualizationArtifactService({
    svgSerializer: { serializeRenderedSvgSnapshot },
    webCrypto: webcrypto,
    BlobConstructor: Blob,
    objectUrlApi: {
      createObjectURL: () => "blob:archived-source-export",
      revokeObjectURL() {},
    },
    visualizationArtifactPublicationPort: { publishPageLocalArtifact() {} },
  });
  const { controller, load, session, acquisition, runtime } = setup({
    artifactService: artifacts,
    graphLayoutSettler: {
      waitForSettledGraphLayout: async () => ({
        status: "settled",
        reason: "stable-frames",
      }),
    },
    waitForDocumentFonts: async () => {},
    waitForBrowserPaint: async () => {},
  });
  const cache = { status: "archived", canRefresh: true };
  acquisition.observeCache = async (root, imports, { onStatus }) => ({
    start: () => onStatus(cache),
    dispose() {},
  });
  runtime.readVisualizationView = () => ({
    language: "en",
    focus: [],
    modes: DEFAULT_VISUALIZATION_MODES,
    forceDistances: DEFAULT_FORCE_LAYOUT_DISTANCES,
  });
  runtime.createRenderedSvgSnapshot = () => ({ widthPx: 640, heightPx: 480 });
  await load("https://example.test/archived.owl");
  const source = {
    kind: "ontology-document-iri",
    identity: "https://example.test/archived.owl",
  };
  await expect(
    controller.exportVisualization({ format: "svg" }),
  ).resolves.toMatchObject({ format: "svg" });
  expect(serializeRenderedSvgSnapshot).toHaveBeenCalledWith(
    expect.objectContaining({
      viewRecipe: expect.objectContaining({ source }),
    }),
    expect.anything(),
  );
  for (const format of ["vowl-json", "turtle"]) {
    await controller.exportVisualization({ format });
  }
  await controller.exportOriginalSource({ documentId: "root" });
  for (const method of [
    "exportCanonicalArtifact",
    "exportTurtleArtifact",
    "exportOriginalSourceArtifact",
  ]) {
    expect(session[method]).toHaveBeenCalledWith(
      expect.objectContaining({ source }),
    );
  }
  expect(controller.getState().source).toEqual({ ...source, cache });
  controller.dispose();
});

test.each([
  [
    "rejects",
    () => Promise.reject(new TypeError("Failed to fetch module")),
    false,
  ],
  [
    "cannot start",
    () => ({
      start() {
        throw new Error("observation start failed");
      },
      dispose: jest.fn(),
    }),
    true,
  ],
])(
  "a committed load stays ready when cache observation %s",
  async (_label, observeCache, disposes) => {
    const { controller, load, acquisition } = setup();
    let observation;
    acquisition.observeCache = async () => {
      observation = await observeCache();
      return observation;
    };
    const state = await load("https://example.test/observed.owl");
    expect(state).toMatchObject({
      status: "ready",
      source: { identity: "https://example.test/observed.owl" },
    });
    expect(state.error).toBeNull();
    expect(state.warnings).toContain(
      "Ontology cache status is unavailable. The document remains available.",
    );
    expect(controller.getState()).toBe(state);
    if (disposes) {
      expect(observation.dispose).toHaveBeenCalledTimes(1);
    }
    await expect(controller.refreshOntologySource()).rejects.toThrow(
      "No archived source is active.",
    );
    controller.dispose();
  },
);

test.each(["original", "turtle", "vowl-json"])(
  "%s publication is cancelled as soon as source replacement starts",
  async (format) => {
    const { controller, load, session, acquisition } = setup();
    await load("urn:first");
    const method =
      format === "original"
        ? "exportOriginalSourceArtifact"
        : format === "turtle"
          ? "exportTurtleArtifact"
          : "exportCanonicalArtifact";
    session[method].mockImplementation(
      ({ signal }) =>
        new Promise((resolve, reject) => {
          void resolve;
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const exporting =
      format === "original"
        ? controller.exportOriginalSource({ documentId: "root" })
        : controller.exportVisualization({ format });
    const failure = expect(exporting).rejects.toMatchObject({
      name: "AbortError",
    });
    await expect(controller.exportVisualization()).rejects.toMatchObject({
      code: "EXPORT_FAILED",
    });
    const remote = deferred();
    acquisition.remote.mockImplementationOnce(() => remote.promise);
    const loading = load("urn:replacement");
    await failure;
    expect(session.load).toHaveBeenCalledTimes(1);
    remote.resolve({ documentIri: "urn:replacement" });
    await loading;
  },
);

test("explicit layout intent is forwarded with the accepted generation", async () => {
  const { controller, runtime, load } = setup();
  await load("urn:first");
  runtime.setGraphLayoutPaused = jest.fn(() => ({ layoutStatus: "paused" }));
  controller.setGraphLayoutPaused({ isPaused: true });
  expect(runtime.setGraphLayoutPaused).toHaveBeenCalledWith({
    loadGeneration: 1,
    isPaused: true,
  });
  expect(controller.getState().layout.status).toBe("paused");
});

test("view layout commands report the actual pause state without waiting for a force tick", async () => {
  const { controller, runtime, session, load } = setup();
  let isPaused = true;
  runtime.readGraphLayoutSnapshot = () => ({ isPaused, hasEnded: false });
  runtime.applyVisualizationView = jest.fn(async ({ layout }) => {
    isPaused = layout === "pause";
  });
  runtime.readCanonicalDrawingState = () => ({});
  session.synchronizeDrawing = jest.fn();
  await load("urn:first");
  await controller.setVisualizationView({ layout: "resume" });
  expect(controller.getState().layout.status).toBe("relaxing");
  await controller.setVisualizationView({ layout: "pause" });
  expect(controller.getState().layout.status).toBe("paused");

  // A later explicit choice can arrive while the older view awaits paint.
  const paint = deferred();
  runtime.applyVisualizationView.mockImplementationOnce(() => paint.promise);
  const view = controller.setVisualizationView({ layout: "pause" });
  const obsolete = expect(view).rejects.toMatchObject({ name: "AbortError" });
  runtime.setGraphLayoutPaused = ({ isPaused: requested }) => {
    isPaused = requested;
    return { layoutStatus: requested ? "paused" : "relaxing" };
  };
  controller.setGraphLayoutPaused({ isPaused: false });
  paint.resolve();
  await obsolete;
  expect(controller.getState().layout.status).toBe("relaxing");
});

test("cancelled source-format selection restores the accepted document without an error", async () => {
  const { controller, load, acquisition, session } = setup();
  await load("urn:first");
  const before = controller.getState();
  acquisition.remote.mockRejectedValueOnce(
    new DOMException("Cancelled", "AbortError"),
  );
  await expect(load("urn:ambiguous")).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(controller.getState()).toEqual(before);
  expect(session.load).toHaveBeenCalledTimes(1);
});

test("import admission resumes only after a new explicit format choice", async () => {
  const { controller, load, acquisition, session } = setup();
  const choice = deferred();
  const context = {
    resolveImport() {},
    choosePendingFormats: jest.fn(() => choice.promise),
  };
  let requireFormat;
  acquisition.createImportContext = jest.fn((_bytes, { onFormatRequired }) => {
    requireFormat = onFormatRequired;
    return context;
  });
  session.load.mockImplementationOnce(async (_request, { signal }) => {
    requireFormat();
    signal.throwIfAborted();
  });
  const loading = load("urn:root");
  for (let turn = 0; turn < 5; turn++) {
    await Promise.resolve();
  }
  expect(controller.getState().status).toBe("loading");
  expect(session.load).toHaveBeenCalledTimes(1);
  expect(context.choosePendingFormats).toHaveBeenCalledTimes(1);
  choice.resolve(true);
  await loading;
  expect(session.load).toHaveBeenCalledTimes(2);
  expect(controller.getState().status).toBe("ready");
  context.choosePendingFormats.mockClear();
  session.load.mockImplementationOnce(async () => {
    requireFormat();
    throw new Error("Unrelated failure");
  });
  await expect(load("urn:other")).rejects.toThrow("Unrelated failure");
  expect(session.load).toHaveBeenCalledTimes(3);
  expect(context.choosePendingFormats).not.toHaveBeenCalled();
});

test("an import acquisition limit aborts admission as a failure, not a missing-import qualification", async () => {
  const { controller, load, acquisition, session } = setup();
  await load("urn:retained");
  let fail;
  acquisition.createImportContext = (_bytes, { onFailure }) => {
    fail = onFailure;
    return { resolveImport() {}, choosePendingFormats: jest.fn() };
  };
  const failure = Object.assign(new RangeError("Import byte limit"), {
    code: "RESOURCE_LIMIT_EXCEEDED",
  });
  session.load.mockImplementationOnce(async (_request, { signal }) => {
    fail(failure);
    signal.throwIfAborted();
  });
  await expect(load("urn:too-large")).rejects.toBe(failure);
  expect(controller.getState()).toMatchObject({
    status: "error",
    source: { identity: "urn:retained" },
    error: { details: { reason: "RESOURCE_LIMIT_EXCEEDED" } },
  });
});

test("worker expiry preserves the accepted document and exposes a useful bounded cause", async () => {
  const { controller, load, session } = setup();
  await load("urn:retained");
  const before = controller.getState();
  session.load.mockRejectedValueOnce(
    Object.assign(new Error("deadline exceeded"), {
      code: "DEADLINE_EXCEEDED",
      details: { stage: "worker", resource: "deadlineMs", source: "secret" },
    }),
  );
  await expect(load("urn:expired")).rejects.toMatchObject({
    code: "DEADLINE_EXCEEDED",
  });
  expect(controller.getState()).toMatchObject({
    source: before.source,
    loadGeneration: before.loadGeneration,
    documentRevision: before.documentRevision,
    error: {
      code: "LOAD_FAILED",
      message: expect.stringContaining("took too long"),
      details: {
        reason: "DEADLINE_EXCEEDED",
        stage: "worker",
        resource: "deadlineMs",
      },
    },
  });
  expect(controller.getState().error.details).not.toHaveProperty("source");
});

test.each([
  ["timeoutMs", "took too long"],
  ["maxRemoteDocumentBytes", "size limit"],
])(
  "remote %s failures preserve their owning resource and accepted source",
  async (resource, message) => {
    const { controller, load, acquisition } = setup();
    await load("urn:retained");
    acquisition.remote.mockRejectedValueOnce(
      new ResourceLimitError("Remote acquisition failed", {
        resource,
        source: "secret",
      }),
    );
    await expect(load("urn:failed")).rejects.toMatchObject({ resource });
    const state = controller.getState();
    expect(state).toMatchObject({
      source: { identity: "urn:retained" },
      error: {
        message: expect.stringContaining(message),
        details: { reason: "RESOURCE_LIMIT_EXCEEDED", resource },
      },
    });
    expect(state.error.details).not.toHaveProperty("source");
  },
);

test("remote syntax guidance does not offer an unavailable format interaction", async () => {
  const { controller, load, acquisition } = setup();
  acquisition.remote.mockRejectedValueOnce(
    Object.assign(new Error("mapping syntax invalid"), {
      code: "MAPPING_SYNTAX_INVALID",
    }),
  );
  await expect(load("urn:failed")).rejects.toMatchObject({
    code: "MAPPING_SYNTAX_INVALID",
  });
  expect(controller.getState().error.message).toContain("Check its syntax");
  expect(controller.getState().error.message).not.toContain(
    "choose its format",
  );
});

test("prefix commands validate the caller generation and strip only the application envelope", async () => {
  const { controller, load, session, runtime } = setup();
  await load("urn:first");
  session.setPrefix = jest.fn(() => session.snapshot());
  controller.setOntologyPrefix({
    loadGeneration: 1,
    name: "example",
    iri: "urn:example:",
  });
  expect(session.setPrefix).toHaveBeenCalledWith(
    { name: "example", iri: "urn:example:" },
    { renderedGraphRuntime: runtime },
  );
  await load("urn:second");
  expect(() =>
    controller.setOntologyPrefix({
      loadGeneration: 1,
      name: "stale",
      iri: "urn:stale:",
    }),
  ).toThrow("retired");
  expect(() =>
    controller.editOntologyMetadata({
      loadGeneration: 1,
      changes: { iri: "urn:stale" },
    }),
  ).toThrow("retired");
  expect(session.setPrefix).toHaveBeenCalledTimes(1);
});
