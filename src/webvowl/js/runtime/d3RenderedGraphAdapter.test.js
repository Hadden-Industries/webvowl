import { beforeAll, describe, expect, jest, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SourceTextModule, SyntheticModule } from "node:vm";
import { color, hierarchy, tree } from "d3";
import { namespaces } from "vowl";
import { canonicalRuntimeRequestFixture } from "../../../app/test/canonicalRuntimeRequestFixture.js";

let assertRenderedGraphRuntimeContract;
let createD3RenderedGraphAdapter;
let createRenderedGraphConfiguration;

const ADAPTER_MODULE_URL = new URL(
  "./d3RenderedGraphAdapter.js",
  import.meta.url,
);
const CONTRACT_SUITE_MODULE_URL = new URL(
  "../../../app/test/renderedGraphRuntimeContract.js",
  import.meta.url,
);
const CONFIGURATION_MODULE_URL = new URL(
  "./renderedGraphConfiguration.js",
  import.meta.url,
);

const SVG_NAMESPACE_IRI = "http://www.w3.org/2000/svg";

const repositoryModulesByUrl = new Map();

function instantiateRepositoryModule(moduleUrl) {
  const moduleIdentifier = moduleUrl.href;
  if (repositoryModulesByUrl.has(moduleIdentifier)) {
    return repositoryModulesByUrl.get(moduleIdentifier);
  }
  const repositoryModule = new SourceTextModule(
    readFileSync(fileURLToPath(moduleUrl), "utf8"),
    { identifier: moduleIdentifier },
  );
  repositoryModulesByUrl.set(moduleIdentifier, repositoryModule);
  return repositoryModule;
}

async function loadRepositoryModule(moduleUrl) {
  const rootModule = instantiateRepositoryModule(moduleUrl);
  await rootModule.link((specifier, referencingModule) => {
    if (specifier === "./renderedGraphInternals.js") {
      return new SyntheticModule(["createRenderedGraphInternals"], function () {
        this.setExport("createRenderedGraphInternals", () => {
          throw new Error("Use the focused renderer fixture.");
        });
      });
    }
    if (specifier === "d3") {
      return new SyntheticModule(["color", "hierarchy", "tree"], function () {
        this.setExport("color", color);
        this.setExport("hierarchy", hierarchy);
        this.setExport("tree", tree);
      });
    }
    if (specifier === "vowl") {
      return new SyntheticModule(["namespaces"], function () {
        this.setExport("namespaces", namespaces);
      });
    }
    return instantiateRepositoryModule(
      new URL(specifier, referencingModule.identifier),
    );
  });
  await rootModule.evaluate();
  return rootModule;
}

beforeAll(async () => {
  ({ createRenderedGraphConfiguration } = (
    await loadRepositoryModule(CONFIGURATION_MODULE_URL)
  ).namespace);
  ({ assertRenderedGraphRuntimeContract } = (
    await loadRepositoryModule(CONTRACT_SUITE_MODULE_URL)
  ).namespace);
  ({ createD3RenderedGraphAdapter } = (
    await loadRepositoryModule(ADAPTER_MODULE_URL)
  ).namespace);
});

class SvgElementFixture {
  constructor(documentObject, localName, namespaceIri) {
    this.attributes = new Map();
    this.childNodes = [];
    this.documentObject = documentObject;
    this.localName = localName;
    this.namespaceURI = namespaceIri;
    // parentNode is read-only on real DOM nodes. The double enforces that so
    // an assignment cannot pass here and throw in a browser.
    this.ownParentNode = null;
    this.style = {
      cssText: "",
      properties: {},
      setProperty(propertyName, propertyValue) {
        this.properties[propertyName] = propertyValue;
      },
    };
    this.textContent = "";
  }

  get tagName() {
    return this.localName;
  }

  get parentNode() {
    return this.ownParentNode;
  }

  appendChild(childElement) {
    childElement.ownParentNode = this;
    this.childNodes.push(childElement);
    return childElement;
  }

  // ChildNode.remove, which every real element has.
  remove() {
    this.ownParentNode?.removeChild(this);
  }

  cloneNode(includeDescendants) {
    const clonedElement = new SvgElementFixture(
      this.documentObject,
      this.localName,
      this.namespaceURI,
    );
    clonedElement.attributes = new Map(this.attributes);
    clonedElement.textContent = this.textContent;
    clonedElement.style = {
      cssText: this.style.cssText,
      properties: { ...this.style.properties },
      setProperty(propertyName, propertyValue) {
        this.properties[propertyName] = propertyValue;
      },
    };
    if (includeDescendants) {
      for (const childElement of this.childNodes) {
        clonedElement.appendChild(childElement.cloneNode(true));
      }
    }
    return clonedElement;
  }

  getAttribute(attributeName) {
    return this.attributes.get(attributeName) ?? null;
  }

  setAttribute(attributeName, attributeValue) {
    this.attributes.set(attributeName, String(attributeValue));
  }

  removeChild(childElement) {
    const childIndex = this.childNodes.indexOf(childElement);
    if (childIndex !== -1) {
      this.childNodes.splice(childIndex, 1);
      childElement.ownParentNode = null;
    }
    return childElement;
  }

  replaceChildren(...childElements) {
    for (const childElement of this.childNodes) {
      childElement.ownParentNode = null;
    }
    this.childNodes = [];
    for (const childElement of childElements) {
      this.appendChild(childElement);
    }
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    const matched = [];
    const visit = (element) => {
      for (const childElement of element.childNodes) {
        const isClassSelector = selector.startsWith(".");
        if (
          selector === "*" ||
          (isClassSelector &&
            (childElement.getAttribute("class") ?? "").includes(
              selector.slice(1),
            )) ||
          (!isClassSelector && childElement.localName === selector)
        ) {
          matched.push(childElement);
        }
        visit(childElement);
      }
    };
    visit(this);
    return matched;
  }
}

class SvgDocumentFixture {
  constructor() {
    this.createdElements = [];
  }

  createElementNS(namespaceIri, localName) {
    const createdElement = new SvgElementFixture(this, localName, namespaceIri);
    this.createdElements.push(createdElement);
    return createdElement;
  }
}

function createForceSimulationFixture() {
  const registeredListeners = new Map();
  let simulationNodes = [];
  let alphaValue = 1;
  let isStopped = false;

  const forceSimulation = {
    alpha(nextAlpha) {
      if (nextAlpha === undefined) {
        return alphaValue;
      }
      alphaValue = nextAlpha;
      return forceSimulation;
    },
    alphaTarget() {
      return forceSimulation;
    },
    force() {
      return forceSimulation;
    },
    nodes(nextNodes) {
      if (nextNodes === undefined) {
        return simulationNodes;
      }
      simulationNodes = nextNodes;
      return forceSimulation;
    },
    on(eventName, listener) {
      registeredListeners.set(eventName, listener);
      return forceSimulation;
    },
    restart() {
      isStopped = false;
      return forceSimulation;
    },
    stop() {
      isStopped = true;
      return forceSimulation;
    },
    get isStopped() {
      return isStopped;
    },
    emit(eventName) {
      if (eventName === "end") {
        alphaValue = 0;
      }
      registeredListeners.get(eventName)?.();
    },
    listenerCount() {
      return [...registeredListeners.values()].filter(
        (listener) => typeof listener === "function",
      ).length;
    },
  };
  return forceSimulation;
}

function createRendererSimulationFixture() {
  const createdSimulations = [];
  return {
    createdSimulations,
    forceSimulation() {
      const forceSimulation = createForceSimulationFixture();
      createdSimulations.push(forceSimulation);
      return forceSimulation;
    },
    forceLink: () => ({ id: () => ({ distance: () => undefined }) }),
    forceManyBody: () => ({ strength: () => undefined }),
    forceCenter: () => ({}),
    forceCollide: () => ({ radius: () => undefined }),
  };
}

function createAdapterHarness() {
  const documentObject = new SvgDocumentFixture();
  const graphContainerElement = documentObject.createElementNS(
    SVG_NAMESPACE_IRI,
    "svg",
  );
  const rendererSimulationFixture = createRendererSimulationFixture();
  // The adapter owns the renderer implementation; the test supplies a
  // deterministic stand-in rather than a live D3 graph.
  function createFilterModuleFixture(initialEnabled = false) {
    let enabledState = initialEnabled;
    let colorMode = "same";
    return {
      enabled(nextEnabledState) {
        if (nextEnabledState === undefined) {
          return enabledState;
        }
        enabledState = nextEnabledState;
        return undefined;
      },
      colorModeType(value) {
        if (value !== undefined) {
          colorMode = value;
        }
        return colorMode;
      },
    };
  }

  const renderedGraphInternalsFixture = {
    editorMode: () => false,
    ontologyEditingState: () => ({}),
    resizeViewport: jest.fn(),
    setRenderingDiagnosticsEnabled: jest.fn(),
    showEditorHintIfNeeded: jest.fn(),
    updateDraggerElements: jest.fn(),
    focuserModule: { handle: () => undefined },
    filterModules: {
      datatypes: createFilterModuleFixture(),
      disjointness: createFilterModuleFixture(),
      objectProperties: createFilterModuleFixture(),
      setOperators: createFilterModuleFixture(),
      subclasses: createFilterModuleFixture(),
    },
    callOrder: [],
    loadCallCount: 0,
    applyCanonicalDrawingRevision: jest.fn(function (drawing) {
      this.canonicalDrawing = structuredClone(drawing);
    }),
    readCanonicalDrawingState() {
      if (!this.canonicalDrawing) {
        throw new Error("No canonical drawing is mounted.");
      }
      return structuredClone({
        camera: this.canonicalDrawing.camera,
        placements: [
          ...this.canonicalDrawing.nodes,
          ...this.canonicalDrawing.labels,
        ].map(({ occurrence, position, pinned }) => ({
          occurrence,
          position,
          pinned,
        })),
      });
    },
    pauseStates: [],
    options: () => ({
      datatypeFilter: () =>
        renderedGraphInternalsFixture.filterModules.datatypes,
      objectPropertyFilter: () =>
        renderedGraphInternalsFixture.filterModules.objectProperties,
      subclassFilter: () =>
        renderedGraphInternalsFixture.filterModules.subclasses,
      disjointPropertyFilter: () =>
        renderedGraphInternalsFixture.filterModules.disjointness,
      setOperatorFilter: () =>
        renderedGraphInternalsFixture.filterModules.setOperators,
      focuserModule: () => renderedGraphInternalsFixture.focuserModule,
      colorExternalsModule: () =>
        renderedGraphInternalsFixture.modeModules.colorExternals,
      compactNotationModule: () =>
        renderedGraphInternalsFixture.modeModules.compactNotation,
      nodeScalingModule: () =>
        renderedGraphInternalsFixture.modeModules.nodeScaling,
      pickAndPinModule: () =>
        renderedGraphInternalsFixture.modeModules.pickAndPin,
      classDistance(value) {
        if (value !== undefined) {
          renderedGraphInternalsFixture.forceDistances.classDistancePx = value;
        }
        return renderedGraphInternalsFixture.forceDistances.classDistancePx;
      },
      datatypeDistance(value) {
        if (value !== undefined) {
          renderedGraphInternalsFixture.forceDistances.datatypeDistancePx =
            value;
        }
        return renderedGraphInternalsFixture.forceDistances.datatypeDistancePx;
      },
      dynamicLabelWidth(nextDynamicLabelWidth) {
        if (!arguments.length) {
          return renderedGraphInternalsFixture.isDynamicLabelWidth;
        }
        renderedGraphInternalsFixture.isDynamicLabelWidth =
          nextDynamicLabelWidth;
        renderedGraphInternalsFixture.dynamicLabelWidths.push(
          nextDynamicLabelWidth,
        );
        return undefined;
      },
      maxLabelWidth(nextMaxLabelWidthPx) {
        if (nextMaxLabelWidthPx === undefined) {
          return renderedGraphInternalsFixture.maxLabelWidths.at(-1) ?? 120;
        }
        renderedGraphInternalsFixture.maxLabelWidths.push(nextMaxLabelWidthPx);
      },
    }),
    initializeSvgRoot() {
      renderedGraphInternalsFixture.callOrder.push("initializeSvgRoot");
      // The renderer builds its SVG root inside the container.
      graphContainerElement.replaceChildren(
        documentObject.createElementNS(SVG_NAMESPACE_IRI, "svg"),
      );
    },
    load(loadGeneration, initialChoices = {}) {
      renderedGraphInternalsFixture.loadChoices = initialChoices;
      renderedGraphInternalsFixture.canonicalDrawing =
        initialChoices.canonicalDrawing;
      if (initialChoices.language !== undefined) {
        renderedGraphInternalsFixture.appliedLanguages.push(
          initialChoices.language,
        );
      }
      renderedGraphInternalsFixture.callOrder.push("load");
      renderedGraphInternalsFixture.loadCallCount += 1;
      const simulation = rendererSimulationFixture.forceSimulation();
      simulation.nodes([
        ...(initialChoices.canonicalDrawing?.nodes ?? []).map(
          ({ occurrence, position }) => ({
            stableLayoutElementKey: `node:${occurrence}`,
            x: position?.x ?? 0,
            y: position?.y ?? 0,
          }),
        ),
        ...(initialChoices.canonicalDrawing?.labels ?? []).map(
          ({ occurrence, position }) => ({
            stableLayoutElementKey: `label:${occurrence}`,
            x: position?.x ?? 0,
            y: position?.y ?? 0,
          }),
        ),
      ]);
      const publish = () =>
        renderedGraphInternalsFixture.installedEventPort.publishGraphLayoutState(
          loadGeneration,
          renderedGraphInternalsFixture.readLayoutState(),
        );
      simulation.on("end", publish).on("tick", publish);
      renderedGraphInternalsFixture.isPaused = initialChoices.isPaused ?? false;
    },
    scaleFactor: () => 1,
    translation: () => [0, 0],
    graphNodeElements: () => ({ each() {} }),
    graphLabelElements: () => [],
    graphLinkElements: () => [],
    math: () => ({}),
    viewportTransforms: [],
    setViewportTransform(scale, translation) {
      renderedGraphInternalsFixture.viewportTransforms.push({
        scale,
        translation,
      });
      graphContainerElement
        .querySelector("svg")
        .setAttribute(
          "transform",
          `translate(${translation.join(",")})scale(${scale})`,
        );
      renderedGraphInternalsFixture.installedEventPort.publishViewportChange(
        scale,
        ...translation,
      );
      return true;
    },
    paused(isPaused) {
      renderedGraphInternalsFixture.pauseStates.push(isPaused);
      renderedGraphInternalsFixture.isPaused = isPaused;
      const simulation = rendererSimulationFixture.createdSimulations.at(-1);
      if (isPaused) {
        simulation.stop();
      } else {
        simulation.alpha(1).restart();
      }
    },
    readLayoutState() {
      const simulation = rendererSimulationFixture.createdSimulations.at(-1);
      return {
        forceAlpha: simulation.alpha(),
        hasEnded: simulation.alpha() === 0,
        isPaused: renderedGraphInternalsFixture.isPaused,
        widthPx: 800,
        heightPx: 600,
        observedAtMs: 123,
        layoutElementPositions: simulation.nodes().map((node) => ({ ...node })),
      };
    },
    readVisibleElementIds() {
      if (this.canonicalDrawing) {
        return {
          nodeIds: this.canonicalDrawing.nodes
            .filter((row) => !row.hidden)
            .map((row) => row.occurrence),
          propertyIds: this.canonicalDrawing.labels
            .filter((row) => !row.hidden)
            .map((row) => row.occurrence),
        };
      }
      throw new Error("No canonical drawing is mounted.");
    },
    pinnedRendererKeys: new Set(),
    readOccurrenceGeometry() {
      return null;
    },
    readArrangement() {
      return this.readLayoutState().layoutElementPositions.map(
        ({ stableLayoutElementKey, x, y }) => ({
          rendererKey: stableLayoutElementKey,
          rendererElementIds: [
            stableLayoutElementKey.slice(
              stableLayoutElementKey.indexOf(":") + 1,
            ),
          ],
          kind: stableLayoutElementKey.startsWith("node:")
            ? "node"
            : "property-label",
          xPx: x,
          yPx: y,
          isPinned: this.pinnedRendererKeys.has(stableLayoutElementKey),
          canMove: true,
          canPin: true,
        }),
      );
    },
    applyArrangement(changes) {
      const positions = rendererSimulationFixture.createdSimulations
        .at(-1)
        .nodes();
      for (const change of changes) {
        const position = positions.find(
          (entry) => entry.stableLayoutElementKey === change.rendererKey,
        );
        if (change.xPx !== undefined) {
          position.x = change.xPx;
          position.y = change.yPx;
        }
        if (change.isPinned === true) {
          this.pinnedRendererKeys.add(change.rendererKey);
        }
        if (change.isPinned === false) {
          this.pinnedRendererKeys.delete(change.rendererKey);
        }
      }
    },
    selectOccurrence(rendererKey) {
      this.installedEventPort.publishRenderedElementSelection(
        rendererKey === null
          ? []
          : [rendererKey.slice(rendererKey.indexOf(":") + 1)],
      );
    },
    isReadyForPaint: () => true,
    clearRenderedGraph() {
      graphContainerElement.replaceChildren();
    },
    dispose() {},
    retireRenderGeneration() {
      rendererSimulationFixture.createdSimulations
        .at(-1)
        ?.on("tick", null)
        .on("end", null)
        .stop();
    },
    setRenderedGraphEventPort(nextPort) {
      renderedGraphInternalsFixture.installedEventPort = nextPort;
    },
    installedEventPort: undefined,
    appliedLanguages: [],
    updateCallCount: 0,
    relocationRequests: 0,
    language(nextLanguage) {
      if (nextLanguage === undefined) {
        return (
          renderedGraphInternalsFixture.appliedLanguages.at(-1) ?? "default"
        );
      }
      renderedGraphInternalsFixture.appliedLanguages.push(nextLanguage);
      return undefined;
    },
    update() {
      renderedGraphInternalsFixture.updateCallCount += 1;
    },
    zoomAndCenterGraph() {
      renderedGraphInternalsFixture.relocationRequests += 1;
    },
    requestedZoomScales: [],
    setSliderZoom(zoomScale) {
      renderedGraphInternalsFixture.requestedZoomScales.push(zoomScale);
    },
    modeModules: {
      colorExternals: createFilterModuleFixture(true),
      compactNotation: createFilterModuleFixture(),
      nodeScaling: createFilterModuleFixture(true),
      pickAndPin: createFilterModuleFixture(),
    },
    isDynamicLabelWidth: true,
    dynamicLabelWidths: [],
    maxLabelWidths: [],
    modeExecutions: [],
    labelWidthAnimations: 0,
    lazyRefreshes: 0,
    executeColorExternalsModule() {
      renderedGraphInternalsFixture.modeExecutions.push("colorExternals");
    },
    executeCompactNotationModule() {
      renderedGraphInternalsFixture.modeExecutions.push("compactNotation");
    },
    executeNodeScalingModule() {
      renderedGraphInternalsFixture.modeExecutions.push("nodeScaling");
    },
    animateDynamicLabelWidth() {
      renderedGraphInternalsFixture.labelWidthAnimations += 1;
    },
    lazyRefresh() {
      renderedGraphInternalsFixture.lazyRefreshes += 1;
    },
    requestedForceLayoutDistances: [],
    forceDistances: { classDistancePx: 200, datatypeDistancePx: 120 },
    setForceLayoutDistances(requestedDistances) {
      Object.assign(
        renderedGraphInternalsFixture.forceDistances,
        requestedDistances,
      );
      renderedGraphInternalsFixture.requestedForceLayoutDistances.push(
        requestedDistances,
      );
    },
    continuousZoomDirections: [],
    startContinuousZoom(zoomDirection) {
      renderedGraphInternalsFixture.continuousZoomDirections.push(
        zoomDirection,
      );
      return true;
    },
    stopContinuousZoom() {
      renderedGraphInternalsFixture.continuousZoomDirections.push(0);
    },
    highlightedElementIds: [],
    currentHighlightIds: new Set(),
    locateRequests: 0,
    highLightNodes(elementIds) {
      renderedGraphInternalsFixture.highlightedElementIds.push(elementIds);
      for (const id of elementIds) {
        renderedGraphInternalsFixture.currentHighlightIds.add(id);
      }
    },
    locateSearchResult() {
      renderedGraphInternalsFixture.locateRequests += 1;
    },
    highlightResets: 0,
    resetSearchHighlight() {
      renderedGraphInternalsFixture.highlightResets += 1;
      renderedGraphInternalsFixture.currentHighlightIds.clear();
    },
    visualizationResets: 0,
    resetVisualization() {
      renderedGraphInternalsFixture.visualizationResets += 1;
    },
  };
  const pendingPaintObservations = [];

  const { renderedGraphRuntime, renderedGraphInteractionPort } =
    createD3RenderedGraphAdapter({
      createRenderer: () => renderedGraphInternalsFixture,
      graphContainerElement,
      observeNextPaint: (loadGeneration, { signal } = {}) =>
        new Promise((resolve) => {
          const paintObservation = { loadGeneration, resolve };
          pendingPaintObservations.push(paintObservation);
          signal?.addEventListener(
            "abort",
            () => {
              const observationIndex =
                pendingPaintObservations.indexOf(paintObservation);
              if (observationIndex !== -1) {
                pendingPaintObservations.splice(observationIndex, 1);
              }
            },
            { once: true },
          );
        }),
      renderedGraphConfiguration: createRenderedGraphConfiguration(),
    });

  function resolvePendingPaint(loadGeneration) {
    const observationIndex = pendingPaintObservations.findIndex(
      (observation) => observation.loadGeneration === loadGeneration,
    );
    if (observationIndex === -1) {
      return false;
    }
    const [observation] = pendingPaintObservations.splice(observationIndex, 1);
    observation.resolve();
    return true;
  }

  return {
    rendererSimulationFixture,
    documentObject,
    renderedGraphInternalsFixture,
    graphContainerElement,
    renderedGraphRuntime,
    renderedGraphTestHarness: {
      completeInitialPaint: resolvePendingPaint,
      completeVisualizationViewApplication: resolvePendingPaint,
      reportRenderedElementSelection: (selectedElementIds) =>
        renderedGraphInternalsFixture.installedEventPort?.publishRenderedElementSelection(
          selectedElementIds,
        ),
      publishRenderedGraphEvent:
        renderedGraphInteractionPort.publishRenderedGraphEvent,
    },
  };
}

describe("D3 rendered graph adapter", () => {
  test("hands the application's expansion element to the renderer it constructs, and nothing unnamed", () => {
    const graphContainerElement = {};
    const selectedOccurrenceExpansionElement = {};
    const renderedGraphConfiguration = createRenderedGraphConfiguration();
    const createRenderer = jest.fn(() => ({
      load() {},
      setRenderedGraphEventPort() {},
    }));
    const dependencies = {
      createRenderer,
      graphContainerElement,
      observeNextPaint: () => Promise.resolve(),
      renderedGraphConfiguration,
    };
    createD3RenderedGraphAdapter({
      ...dependencies,
      selectedOccurrenceExpansionElement,
    });
    expect(createRenderer).toHaveBeenLastCalledWith(
      graphContainerElement,
      renderedGraphConfiguration,
      { selectedOccurrenceExpansionElement },
    );
    // A host without the slot still gets a renderer; it simply never expands.
    createD3RenderedGraphAdapter(dependencies);
    expect(createRenderer).toHaveBeenLastCalledWith(
      graphContainerElement,
      renderedGraphConfiguration,
      { selectedOccurrenceExpansionElement: undefined },
    );
    expect(() =>
      createD3RenderedGraphAdapter({
        ...dependencies,
        occurrenceExpansionElement: {},
      }),
    ).toThrow("invalid dependency field set");
  });

  test("applies initial view values before first paint without UI callbacks or redraws of retired data", async () => {
    const harness = createAdapterHarness();
    const { renderedGraphRuntime, renderedGraphInternalsFixture: renderer } =
      harness;
    const initialDrawing = canonicalRuntimeRequestFixture(1);
    initialDrawing.layout = "pause";
    initialDrawing.drawing.labelSelection = { mode: "language", range: "de" };
    initialDrawing.drawing.display.nodeScaling = "uniform";
    const loading = renderedGraphRuntime.replaceCanonicalDrawing(
      {
        ...initialDrawing,
        initialVisualization: {
          view: {
            language: "de",
            layout: "pause",
            filters: { disjointness: "show" },
            zoomScale: 0.38,
            translation: { xPx: 0, yPx: -20 },
          },
          modes: {
            nodeScaling: false,
            dynamicLabelWidth: false,
            colorExternalsMode: "gradient",
          },
          forceDistances: { classDistancePx: 300, datatypeDistancePx: 180 },
        },
      },
      { signal: new AbortController().signal },
    );
    const outcome = loading.catch((error) => error);
    expect(renderer.modeModules.nodeScaling.enabled()).toBe(false);
    expect(renderer.isDynamicLabelWidth).toBe(false);
    expect(renderer.modeModules.colorExternals.colorModeType()).toBe(
      "gradient",
    );
    expect(renderer.forceDistances).toEqual({
      classDistancePx: 300,
      datatypeDistancePx: 180,
    });
    expect(renderer.loadChoices).toEqual({
      canonicalDrawing: initialDrawing.drawing,
      isPaused: true,
      centerViewport: false,
    });
    expect(renderer.viewportTransforms).toEqual([
      { scale: 0.38, translation: [0, -20] },
    ]);
    expect(renderer.updateCallCount).toBe(0);
    expect(renderer.modeExecutions).toEqual([]);
    expect(harness.renderedGraphTestHarness.completeInitialPaint(1)).toBe(true);
    expect(await outcome).toEqual({ loadGeneration: 1, documentRevision: 0 });
    expect(renderedGraphRuntime.readGraphLayoutSnapshot().isPaused).toBe(true);
  });

  test("satisfies the reusable rendered graph runtime contract", async () => {
    await assertRenderedGraphRuntimeContract({
      createAdapterHarness,
      expect,
    });
  });

  const replacementRequest = canonicalRuntimeRequestFixture;

  test("fits a fresh drawing once before its accepted paint without starting a camera animation", async () => {
    const harness = createAdapterHarness();
    const renderer = harness.renderedGraphInternalsFixture;
    const fitted = [];
    renderer.zoomAndCenterGraph = (dynamic, options) => {
      fitted.push({ dynamic, options });
      renderer.setViewportTransform(0.25, [200, 150]);
    };
    let accepted = false;
    const mounting = harness.renderedGraphRuntime
      .replaceCanonicalDrawing({
        ...replacementRequest(1),
        fitInitialDrawing: true,
      })
      .then(() => {
        accepted = true;
      });
    expect(fitted).toHaveLength(1);
    expect(fitted[0].options.animate).toBe(false);
    expect(fitted[0].options.signal.aborted).toBe(false);
    expect(accepted).toBe(false);
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await mounting;
    expect(renderer.viewportTransforms.at(-1)).toEqual({
      scale: 0.25,
      translation: [200, 150],
    });
    const drawing = replacementRequest(1).drawing;
    harness.renderedGraphRuntime.applyCanonicalDrawingRevision({
      loadGeneration: 1,
      baseRevision: 0,
      documentRevision: 0,
      drawing,
    });
    expect(fitted).toHaveLength(1);
  });

  test.each([false, true])(
    "fresh layout starts after paint only while its mount is current (retired: %s)",
    async (retired) => {
      const harness = createAdapterHarness();
      const renderer = harness.renderedGraphInternalsFixture;
      const load = renderer.load.bind(renderer);
      const completeInitialPaint = jest.fn();
      renderer.load = (...args) => {
        load(...args);
        return completeInitialPaint;
      };
      const mounting = harness.renderedGraphRuntime.replaceCanonicalDrawing({
        ...replacementRequest(1),
        fitInitialDrawing: true,
      });
      const outcome = mounting.catch((error) => error.name);
      expect(renderer.loadChoices.prepareInitialDrawing).toBe(true);
      expect(renderer.loadChoices.isPaused).toBe(false);
      expect(completeInitialPaint).not.toHaveBeenCalled();
      if (retired) {
        harness.renderedGraphRuntime.clearRenderedGraph();
      }
      harness.renderedGraphTestHarness.completeInitialPaint(1);
      await outcome;
      expect(completeInitialPaint).toHaveBeenCalledTimes(retired ? 0 : 1);
    },
  );

  test("a retired drawing waiting for geometry cannot perform its initial fit", async () => {
    const harness = createAdapterHarness();
    const renderer = harness.renderedGraphInternalsFixture;
    renderer.isReadyForPaint = () => false;
    const fit = jest.fn();
    renderer.zoomAndCenterGraph = fit;
    const mounting = harness.renderedGraphRuntime.replaceCanonicalDrawing({
      ...replacementRequest(1),
      fitInitialDrawing: true,
    });
    const outcome = mounting.catch((error) => error.name);
    harness.renderedGraphRuntime.clearRenderedGraph();
    expect(await outcome).toBe("AbortError");
    expect(fit).not.toHaveBeenCalled();
  });

  test("a reader's camera change while the first geometry is pending wins over automatic fitting", async () => {
    const harness = createAdapterHarness();
    const renderer = harness.renderedGraphInternalsFixture;
    let ready = false;
    renderer.isReadyForPaint = () => ready;
    const fit = jest.fn();
    renderer.zoomAndCenterGraph = fit;
    const mounting = harness.renderedGraphRuntime.replaceCanonicalDrawing({
      ...replacementRequest(1),
      fitInitialDrawing: true,
    });
    renderer.setViewportTransform(0.7, [123, 456]);
    renderer.scaleFactor = () => 0.7;
    renderer.translation = () => [123, 456];
    ready = true;
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    for (let turn = 0; turn < 6; turn++) {
      await Promise.resolve();
    }
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await mounting;
    expect(fit).not.toHaveBeenCalled();
    expect(renderer.viewportTransforms.at(-1)).toEqual({
      scale: 0.7,
      translation: [123, 456],
    });
  });

  async function loadGeneration(adapterHarness, generation) {
    const replacementPromise =
      adapterHarness.renderedGraphRuntime.replaceCanonicalDrawing(
        replacementRequest(generation),
        {},
      );
    adapterHarness.renderedGraphTestHarness.completeInitialPaint(generation);
    await replacementPromise;
  }

  test("revises native document records within the same load and rejects obsolete revisions", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const runtime = harness.renderedGraphRuntime;
    const renderer = harness.renderedGraphInternalsFixture;
    const before = runtime.readRenderedArrangement();
    const drawing = replacementRequest(1).drawing;
    drawing.nodes[0].principal.iri = "https://example.test/Renamed";
    drawing.applicationBindings[0].semanticReferences[0].iri =
      "https://example.test/Renamed";
    const result = runtime.applyCanonicalDrawingRevision({
      loadGeneration: 1,
      baseRevision: 0,
      documentRevision: 1,
      drawing,
    });
    expect(renderer.loadCallCount).toBe(1);
    expect(renderer.applyCanonicalDrawingRevision).toHaveBeenCalledTimes(1);
    expect(renderer.applyCanonicalDrawingRevision.mock.calls[0][0]).not.toBe(
      drawing,
    );
    expect(result.loadGeneration).toBe(1);
    expect(
      runtime.readVisibleRenderedGraphSnapshot().visibleElementReferences,
    ).toContainEqual({ kind: "class", iri: "https://example.test/Renamed" });
    expect(runtime.readRenderedArrangement().occurrences[0].reference).toEqual(
      before.occurrences[0].reference,
    );
    expect(
      runtime.readRenderedArrangement().occurrences[0]
        .ontologyElementReferences,
    ).toContainEqual({ kind: "class", iri: "https://example.test/Renamed" });
    expect(() =>
      runtime.applyCanonicalDrawingRevision({
        loadGeneration: 2,
        baseRevision: 1,
        documentRevision: 2,
        drawing,
      }),
    ).toThrow();
    expect(renderer.applyCanonicalDrawingRevision).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  test("arranges only the addressed current occurrence and preserves zero coordinates and pins", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const runtime = harness.renderedGraphRuntime;
    const before = runtime.readRenderedArrangement();
    const person = before.occurrences.find(
      (entry) => entry.recordTargets[0]?.recordToken === 1,
    );
    const moving = runtime.setRenderedArrangement({
      changes: [
        { reference: person.reference, xPx: 0, yPx: -12, isPinned: true },
      ],
    });
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
    const after = await moving;
    expect(
      after.occurrences.find(
        (entry) =>
          entry.reference.occurrenceId === person.reference.occurrenceId,
      ),
    ).toMatchObject({
      xPx: 0,
      yPx: -12,
      isPinned: true,
    });
    expect(
      before.occurrences.find(
        (entry) => entry.recordTargets[0]?.recordToken === 1,
      ),
    ).toMatchObject({ xPx: 30, yPx: 41, isPinned: false });
    expect(Object.isFrozen(before.occurrences[0].reference)).toBe(true);
    expect(
      after.occurrences.find(
        (entry) => entry.recordTargets[0]?.recordToken === 2,
      ),
    ).toMatchObject({ xPx: 37, yPx: 36 });
    const unpinning = runtime.setRenderedArrangement({
      changes: [{ reference: person.reference, isPinned: false }],
    });
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
    expect((await unpinning).occurrences[0].isPinned).toBe(false);
  });

  test("a full batch reads the drawing once before mutation and once after paint", async () => {
    const harness = createAdapterHarness();
    const runtime = harness.renderedGraphRuntime;
    const renderer = harness.renderedGraphInternalsFixture;
    const request = replacementRequest(1);
    const { nodes, applicationBindings } = request.drawing;
    for (let i = nodes.length; i < 100; i++) {
      const occurrence = `extra-${i}`;
      nodes.push({ ...nodes[0], occurrence });
      applicationBindings.push({
        ...applicationBindings[0],
        occurrence,
        runtimeReference: { loadGeneration: 1, occurrenceId: occurrence },
      });
    }
    const mounting = runtime.replaceCanonicalDrawing(request);
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await mounting;
    const before = runtime.readRenderedArrangement();
    const changes = before.occurrences
      .slice(1)
      .reverse()
      .map(({ reference }, i) => ({ reference, xPx: i, yPx: i + 1 }));
    expect(changes).toHaveLength(100);
    const reads = jest.spyOn(renderer, "readArrangement");
    const moving = runtime.setRenderedArrangement({ changes });
    expect(reads).toHaveBeenCalledTimes(1);
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
    const after = await moving;
    expect(reads).toHaveBeenCalledTimes(2);
    expect(after.occurrences[0]).toEqual(before.occurrences[0]);
    expect(after.occurrences.slice(1).reverse()).toMatchObject(changes);
    runtime.dispose();
  });

  test("rejects a whole arrangement request before mutation when any occurrence is absent or retired", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const runtime = harness.renderedGraphRuntime;
    const before = runtime.readRenderedArrangement();
    const reference = before.occurrences[0].reference;
    await expect(
      runtime.setRenderedArrangement({
        changes: [
          { reference, xPx: 400, yPx: 500 },
          {
            reference: { ...reference, occurrenceId: "absent" },
            isPinned: true,
          },
        ],
      }),
    ).rejects.toThrow();
    expect(runtime.readRenderedArrangement()).toEqual(before);
    await loadGeneration(harness, 2);
    const next = runtime.readRenderedArrangement();
    await expect(
      runtime.setRenderedArrangement({
        changes: [{ reference, isPinned: true }],
      }),
    ).rejects.toThrow();
    expect(runtime.readRenderedArrangement()).toEqual(next);
  });

  test("a drawing retired while reading a request cannot receive the batch", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const runtime = harness.renderedGraphRuntime;
    const apply = jest.spyOn(
      harness.renderedGraphInternalsFixture,
      "applyArrangement",
    );
    const { reference } = runtime.readRenderedArrangement().occurrences[0];
    const changes = [{ reference, isPinned: true }];
    const moving = runtime.setRenderedArrangement({
      get changes() {
        runtime.clearRenderedGraph();
        return changes;
      },
    });
    await expect(moving).rejects.toMatchObject({ name: "AbortError" });
    expect(apply).not.toHaveBeenCalled();
    runtime.dispose();
  });

  test("selects a drawn occurrence through the same native focus and selection events", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const runtime = harness.renderedGraphRuntime;
    const events = [];
    runtime.subscribeToRenderedGraphEvents((event) => events.push(event));
    const person = runtime
      .readRenderedArrangement()
      .occurrences.find((entry) => entry.recordTargets[0]?.recordToken === 1);
    await runtime.selectRenderedOccurrence({ reference: person.reference });
    expect(
      events.findLast(
        (event) => event.kind === "document-record-selection-changed",
      )?.payload.recordTarget,
    ).toEqual({ loadGeneration: 1, recordToken: 1 });
    expect(
      events.findLast(
        (event) => event.kind === "rendered-element-selection-changed",
      )?.payload.selectedOntologyElementReferences,
    ).toEqual([{ kind: "class", iri: "https://example.test/Person" }]);
    await runtime.selectRenderedOccurrence({ reference: null });
    expect(
      events.findLast(
        (event) => event.kind === "document-record-selection-changed",
      )?.payload.recordTarget,
    ).toBeNull();
    expect(
      events.findLast(
        (event) => event.kind === "rendered-element-selection-changed",
      )?.payload.selectedOntologyElementReferences,
    ).toEqual([]);
  });

  test("stops the retired generation's simulation when superseded", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const retiredSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations[0];

    const replacementPromise =
      adapterHarness.renderedGraphRuntime.replaceCanonicalDrawing(
        replacementRequest(2),
        {},
      );
    adapterHarness.renderedGraphTestHarness.completeInitialPaint(2);
    await replacementPromise;

    expect(retiredSimulation.isStopped).toBe(true);
    expect(retiredSimulation.listenerCount()).toBe(0);
  });

  test("does not complete a load while the renderer still hides its initial geometry", async () => {
    const adapterHarness = createAdapterHarness();
    let isReadyForPaint = false;
    adapterHarness.renderedGraphInternalsFixture.isReadyForPaint = () =>
      isReadyForPaint;
    const replacement =
      adapterHarness.renderedGraphRuntime.replaceCanonicalDrawing(
        replacementRequest(1),
        {},
      );
    let hasCompleted = false;
    void replacement.then(() => {
      hasCompleted = true;
    });
    adapterHarness.renderedGraphTestHarness.completeInitialPaint(1);
    for (let turn = 0; turn < 6; turn += 1) {
      await Promise.resolve();
    }
    expect(hasCompleted).toBe(false);
    isReadyForPaint = true;
    expect(
      adapterHarness.renderedGraphTestHarness.completeInitialPaint(1),
    ).toBe(true);
    for (let turn = 0; turn < 6; turn += 1) {
      await Promise.resolve();
    }
    expect(hasCompleted).toBe(false);
    expect(
      adapterHarness.renderedGraphTestHarness.completeInitialPaint(1),
    ).toBe(true);
    await replacement;
  });

  test("publishes no event from a retired generation's force end", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const retiredSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations[0];
    const publishedEvents = [];
    adapterHarness.renderedGraphRuntime.subscribeToRenderedGraphEvents(
      (event) => publishedEvents.push(event.kind),
    );

    await loadGeneration(adapterHarness, 2);
    expect(publishedEvents).toEqual([]);
    publishedEvents.length = 0;
    retiredSimulation.emit("end");

    expect(publishedEvents).toEqual([]);
  });

  test("retires the actual renderer when its caller cancels before first paint", async () => {
    const harness = createAdapterHarness();
    const caller = new AbortController();
    const events = [];
    harness.renderedGraphRuntime.subscribeToRenderedGraphEvents((event) =>
      events.push(event),
    );
    const replacement = harness.renderedGraphRuntime.replaceCanonicalDrawing(
      replacementRequest(1),
      { signal: caller.signal },
    );
    const simulation =
      harness.rendererSimulationFixture.createdSimulations.at(-1);
    expect(events).toEqual([]);
    events.length = 0;
    expect(simulation.isStopped).toBe(false);
    caller.abort();
    await expect(replacement).rejects.toMatchObject({ name: "AbortError" });
    expect(simulation.isStopped).toBe(true);
    expect(simulation.listenerCount()).toBe(0);
    harness.renderedGraphInternalsFixture.installedEventPort.publishGraphLayoutState(
      1,
      { forceAlpha: 0.1, hasEnded: false, isPaused: false },
    );
    expect(events).toEqual([]);
  });

  test("rejects a snapshot request for a superseded generation", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    await loadGeneration(adapterHarness, 2);

    expect(() =>
      adapterHarness.renderedGraphRuntime.createRenderedSvgSnapshot({
        loadGeneration: 1,
      }),
    ).toThrow(expect.objectContaining({ name: "AbortError" }));
    expect(() =>
      adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
        loadGeneration: 1,
        isPaused: true,
      }),
    ).toThrow(expect.objectContaining({ name: "AbortError" }));
  });

  test("retires native drawing when model mounting throws synchronously", async () => {
    const harness = createAdapterHarness();
    const nativeLoad = harness.renderedGraphInternalsFixture.load;
    harness.renderedGraphInternalsFixture.load = (generation) => {
      nativeLoad(generation);
      throw new Error("The native renderer failed while drawing.");
    };
    await expect(
      harness.renderedGraphRuntime.replaceCanonicalDrawing(
        replacementRequest(1),
      ),
    ).rejects.toThrow("The native renderer failed while drawing.");
    const simulation =
      harness.rendererSimulationFixture.createdSimulations.at(-1);
    expect(simulation.isStopped).toBe(true);
    expect(simulation.listenerCount()).toBe(0);
    expect(() =>
      harness.renderedGraphRuntime.readGraphLayoutSnapshot(),
    ).toThrow("No completed graph layout snapshot exists.");
  });

  test("resumes a layout that had not finished", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const forceSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations.at(-1);

    adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
      loadGeneration: 1,
      isPaused: true,
    });
    expect(forceSimulation.isStopped).toBe(true);

    adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
      loadGeneration: 1,
      isPaused: false,
    });

    // A reader who pauses mid-layout and resumes expects it to carry on.
    expect(forceSimulation.isStopped).toBe(false);
  });

  test("reheats a finished layout when the reader resumes it", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const forceSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations.at(-1);
    // The layout reaches its own end, as it does once a graph settles.
    forceSimulation.emit("end");

    adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
      loadGeneration: 1,
      isPaused: true,
    });
    const resumeResult =
      adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
        loadGeneration: 1,
        isPaused: false,
      });

    // Resume means the same action after natural settlement as during motion.
    // Export avoids asking for resume when the layout had already ended.
    expect(forceSimulation.isStopped).toBe(false);
    expect(resumeResult.layoutStatus).toBe("relaxing");
    expect(
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot(),
    ).toMatchObject({
      isPaused: false,
      hasEnded: false,
      forceAlpha: 1,
    });
  });

  test("projects deeply frozen snapshots that no caller can mutate", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    const visibleRenderedGraphSnapshot =
      adapterHarness.renderedGraphRuntime.readVisibleRenderedGraphSnapshot();
    const graphLayoutSnapshot =
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot();

    for (const frozenValue of [
      visibleRenderedGraphSnapshot,
      visibleRenderedGraphSnapshot.visibleElementReferences,
      visibleRenderedGraphSnapshot.visibleElementReferences[0],
      graphLayoutSnapshot.layoutElementPositions,
    ]) {
      expect(Object.isFrozen(frozenValue)).toBe(true);
    }

    expect(() => {
      "use strict";
      visibleRenderedGraphSnapshot.visibleElementReferences.push({
        kind: "class",
        iri: "https://example.test/Injected",
      });
    }).toThrow();
    expect(
      adapterHarness.renderedGraphRuntime.readVisibleRenderedGraphSnapshot()
        .visibleElementReferences.length,
    ).toBe(visibleRenderedGraphSnapshot.visibleElementReferences.length);
  });

  test("restores standing focus synchronously without requesting a paint", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const focus = [{ kind: "class", iri: "http://xmlns.com/foaf/0.1/Person" }];
    harness.renderedGraphRuntime.setVisualizationFocus({
      loadGeneration: 1,
      focus,
    });
    expect(harness.renderedGraphRuntime.readVisualizationView().focus).toEqual(
      focus,
    );
    harness.renderedGraphRuntime.setVisualizationFocus({
      loadGeneration: 1,
      focus: [],
    });
    expect(harness.renderedGraphRuntime.readVisualizationView().focus).toEqual(
      [],
    );
    expect(() =>
      harness.renderedGraphRuntime.setVisualizationFocus({
        loadGeneration: 2,
        focus,
      }),
    ).toThrow();
    expect(harness.renderedGraphRuntime.readVisualizationView().focus).toEqual(
      [],
    );
  });

  test("applies a requested magnification to the renderer", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        zoomScale: 2.5,
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    expect(
      adapterHarness.renderedGraphInternalsFixture.requestedZoomScales,
    ).toEqual([2.5]);
  });

  test("observes the drawing's positions, energy and measured viewport", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    adapterHarness.renderedGraphInternalsFixture.readLayoutState = () => ({
      forceAlpha: 0.27,
      hasEnded: false,
      isPaused: false,
      widthPx: 1234,
      heightPx: 567,
      observedAtMs: 321,
      layoutElementPositions: [
        { stableLayoutElementKey: "node:Person", x: 37, y: -81 },
        { stableLayoutElementKey: "label:knows", x: 101, y: 42 },
      ],
    });
    expect(
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot(),
    ).toEqual({
      loadGeneration: 1,
      forceAlpha: 0.27,
      hasEnded: false,
      isPaused: false,
      widthPx: 1234,
      heightPx: 567,
      observedAtMs: 321,
      layoutElementPositions: [
        { stableLayoutElementKey: "node:Person", x: 37, y: -81 },
        { stableLayoutElementKey: "label:knows", x: 101, y: 42 },
      ],
    });
  });

  test("pans without reheating the force and waits for its visible result", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const translations = [];
    harness.renderedGraphInternalsFixture.panViewport = (translation) =>
      translations.push({ ...translation });
    const before = harness.renderedGraphRuntime.readGraphLayoutSnapshot();
    let completed = false;
    const view = harness.renderedGraphRuntime
      .applyVisualizationView({
        loadGeneration: 1,
        translation: { xPx: -180.5, yPx: 72 },
      })
      .then((value) => {
        completed = true;
        return value;
      });
    const outcome = view.catch((error) => error);
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
    for (let turn = 0; turn < 8; turn++) {
      await Promise.resolve();
    }
    expect(translations).toEqual([{ xPx: -180.5, yPx: 72 }]);
    expect(completed).toBe(false);
    expect(
      harness.renderedGraphTestHarness.completeVisualizationViewApplication(1),
    ).toBe(true);
    const result = await outcome;
    expect(result.appliedVisualizationView).not.toHaveProperty("translation");
    expect(harness.renderedGraphRuntime.readGraphLayoutSnapshot()).toEqual(
      before,
    );
  });

  test("counts the current rendered projection rather than every model record", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    adapterHarness.renderedGraphInternalsFixture.readVisibleElementIds =
      () => ({
        nodeIds: ["Person"],
        propertyIds: [],
      });
    expect(
      adapterHarness.renderedGraphRuntime.readVisibleRenderedGraphSnapshot(),
    ).toMatchObject({
      visibleGraphCounts: { visibleNodeCount: 1, visiblePropertyCount: 0 },
      visibleElementReferences: [
        { kind: "class", iri: "https://example.test/Person" },
      ],
      visibleRelationshipReferences: [],
    });
  });

  test("reports label width only after the native animation and paint finish", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    let finishAnimation;
    harness.renderedGraphInternalsFixture.animateDynamicLabelWidth = () =>
      new Promise((resolve) => {
        finishAnimation = resolve;
      });
    let completed = false;
    const operation = Promise.resolve(
      harness.renderedGraphRuntime.setVisualizationModes({
        maxLabelWidthPx: 20,
      }),
    ).then((result) => {
      completed = true;
      return result;
    });
    await Promise.resolve();
    expect(completed).toBe(false);
    finishAnimation(true);
    for (let turn = 0; turn < 6; turn++) {
      await Promise.resolve();
    }
    expect(completed).toBe(false);
    expect(
      harness.renderedGraphTestHarness.completeVisualizationViewApplication(1),
    ).toBe(true);
    expect(await operation).toMatchObject({ modes: { maxLabelWidthPx: 20 } });
  });

  test("reset applies shared defaults and observes the completed drawing", async () => {
    const harness = createAdapterHarness();
    await harness.renderedGraphRuntime.setVisualizationModes({
      compactNotation: true,
      maxLabelWidthPx: 80,
      colorExternalsMode: "gradient",
    });
    await loadGeneration(harness, 1);
    harness.renderedGraphRuntime.setGraphLayoutPaused({
      loadGeneration: 1,
      isPaused: true,
    });
    let complete = false;
    const reset = Promise.resolve(
      harness.renderedGraphRuntime.resetVisualization(),
    ).then((value) => {
      complete = true;
      return value;
    });
    await Promise.resolve();
    expect(complete).toBe(false);
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
    const result = await reset;
    expect(result).toMatchObject({
      filters: {
        disjointness: "hide",
        datatypes: "show",
        objectProperties: "show",
        setOperators: "show",
        subclasses: "show",
      },
      focus: [],
      modes: {
        compactNotation: false,
        maxLabelWidthPx: 120,
        colorExternalsMode: "same",
      },
      forceDistances: { classDistancePx: 200, datatypeDistancePx: 120 },
    });
    expect(
      harness.renderedGraphRuntime.readGraphLayoutSnapshot().isPaused,
    ).toBe(false);
  });

  test("a cancelled reset still reports defaults already applied to the drawing", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const events = [];
    harness.renderedGraphRuntime.subscribeToRenderedGraphEvents((event) =>
      events.push(event),
    );
    const caller = new AbortController();
    const reset = harness.renderedGraphRuntime.resetVisualization({
      signal: caller.signal,
    });
    caller.abort(new DOMException("Cancelled", "AbortError"));
    await expect(reset).rejects.toMatchObject({ name: "AbortError" });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "visualization-view-changed",
        loadGeneration: 1,
        payload: expect.objectContaining({
          appliedVisualizationView: expect.objectContaining({
            modes: expect.objectContaining({ maxLabelWidthPx: 120 }),
            focus: [],
          }),
        }),
      }),
    );
  });

  test("applies each requested display mode and refreshes once", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;

    const modeApplication =
      adapterHarness.renderedGraphRuntime.setVisualizationModes({
        colorExternals: true,
        nodeScaling: true,
        maxLabelWidthPx: 180,
      });

    expect(internals.modeExecutions).toEqual(["colorExternals", "nodeScaling"]);
    expect(internals.modeModules.colorExternals.enabled()).toBe(true);
    expect(internals.modeModules.nodeScaling.enabled()).toBe(true);
    expect(internals.maxLabelWidths).toEqual([180]);
    expect(internals.labelWidthAnimations).toBe(1);
    expect(internals.lazyRefreshes).toBe(1);
    await Promise.resolve();
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await modeApplication;
  });

  test("publishes actual display choices after caller cancellation finishes native geometry", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const events = [];
    harness.renderedGraphRuntime.subscribeToRenderedGraphEvents((event) =>
      events.push(event),
    );
    harness.renderedGraphInternalsFixture.animateDynamicLabelWidth = ({
      signal,
    }) =>
      new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve(false), { once: true }),
      );
    const caller = new AbortController();
    const action = harness.renderedGraphRuntime.setVisualizationModes(
      { maxLabelWidthPx: 20 },
      { signal: caller.signal },
    );
    caller.abort(new DOMException("Cancelled", "AbortError"));
    await expect(action).rejects.toMatchObject({ name: "AbortError" });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "visualization-view-changed",
        loadGeneration: 1,
        payload: expect.objectContaining({
          appliedVisualizationView: expect.objectContaining({
            modes: expect.objectContaining({ maxLabelWidthPx: 20 }),
          }),
        }),
      }),
    );
  });

  test.each([
    ["zoomAndCenterGraph", { viewport: "zoom-and-center" }],
    ["locateSearchResult", { viewport: "focus-next" }],
    ["setSliderZoom", { zoomScale: 2 }],
  ])(
    "waits for %s to finish before reporting the view applied",
    async (method, request) => {
      const adapterHarness = createAdapterHarness();
      await loadGeneration(adapterHarness, 1);
      let finishTransition;
      adapterHarness.renderedGraphInternalsFixture[method] = () =>
        new Promise((resolve) => {
          finishTransition = resolve;
        });
      const application =
        adapterHarness.renderedGraphRuntime.applyVisualizationView({
          loadGeneration: 1,
          ...request,
        });
      let hasCompleted = false;
      void application.then(() => {
        hasCompleted = true;
      });
      adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
        1,
      );
      for (let turn = 0; turn < 6; turn += 1) {
        await Promise.resolve();
      }
      expect(typeof finishTransition).toBe("function");
      expect(hasCompleted).toBe(false);
      finishTransition(true);
      await application;
    },
  );

  test.each(["caller", "replacement", "newer-view", "disposal"])(
    "cancels a viewport transition on %s retirement",
    async (retirement) => {
      const harness = createAdapterHarness();
      await loadGeneration(harness, 1);
      const caller = new AbortController();
      let transitionSignal;
      harness.renderedGraphInternalsFixture.zoomAndCenterGraph = (
        _dynamic,
        options,
      ) => {
        transitionSignal = options?.signal;
        return new Promise((resolve) => {
          transitionSignal?.addEventListener("abort", () => resolve(false), {
            once: true,
          });
        });
      };
      const application = harness.renderedGraphRuntime.applyVisualizationView(
        { loadGeneration: 1, viewport: "zoom-and-center" },
        { signal: caller.signal },
      );
      const outcome = application.then(
        () => "completed",
        (error) => error.name,
      );
      harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
      for (let turn = 0; turn < 6; turn += 1) {
        await Promise.resolve();
      }
      expect(transitionSignal).toBeInstanceOf(AbortSignal);
      if (retirement === "caller") {
        caller.abort();
      }
      if (retirement === "replacement") {
        await loadGeneration(harness, 2);
      }
      if (retirement === "disposal") {
        harness.renderedGraphRuntime.dispose();
      }
      if (retirement === "newer-view") {
        const nextView = harness.renderedGraphRuntime.applyVisualizationView({
          loadGeneration: 1,
          focus: [],
        });
        harness.renderedGraphTestHarness.completeVisualizationViewApplication(
          1,
        );
        await nextView;
      }
      expect(transitionSignal.aborted).toBe(true);
      expect(await outcome).toBe("AbortError");
    },
  );

  test("reports retained view choices after filtering after a replacement", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    harness.renderedGraphInternalsFixture.filterModules.datatypes.enabled(true);
    harness.renderedGraphInternalsFixture.language("en");
    const request = replacementRequest(2);
    request.drawing.labelSelection = { mode: "language", range: "en" };
    const replacement = harness.renderedGraphRuntime.replaceCanonicalDrawing({
      ...request,
      initialVisualization: { view: { filters: { datatypes: "hide" } } },
    });
    harness.renderedGraphTestHarness.completeInitialPaint(2);
    await replacement;
    const application = harness.renderedGraphRuntime.applyVisualizationView({
      loadGeneration: 2,
    });
    harness.renderedGraphTestHarness.completeVisualizationViewApplication(2);
    const { appliedVisualizationView } = await application;
    expect(appliedVisualizationView.language).toBe("en");
    expect(appliedVisualizationView.filters.datatypes).toBe("hide");
  });

  test("animates labels back when dynamic label width is switched off", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;

    // Labels already clamped to a maximum have to be animated back to their
    // full width, so switching the mode off animates just as switching it on
    // does. Skipping it would leave them clamped until something else redrew.
    const modeApplication =
      adapterHarness.renderedGraphRuntime.setVisualizationModes({
        dynamicLabelWidth: false,
      });

    expect(internals.labelWidthAnimations).toBe(1);
    await Promise.resolve();
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await modeApplication;
  });

  test("leaves labels alone when a width changes while the mode is off", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;
    const modeApplication =
      adapterHarness.renderedGraphRuntime.setVisualizationModes({
        dynamicLabelWidth: false,
      });
    await Promise.resolve();
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await modeApplication;
    internals.labelWidthAnimations = 0;

    // A width that no label is sizing itself to is not visible, so there is
    // nothing to animate into place.
    const widthApplication =
      adapterHarness.renderedGraphRuntime.setVisualizationModes({
        maxLabelWidthPx: 200,
      });

    expect(internals.maxLabelWidths).toEqual([200]);
    expect(internals.labelWidthAnimations).toBe(0);
    await Promise.resolve();
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await widthApplication;
  });

  test("holds the layout still when a view asks it to pause", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const forceSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations.at(-1);

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        layout: "pause",
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // An agent asking to pause reaches the simulation the same way the
    // reader's own control does, so a held graph is held whoever asked.
    expect(forceSimulation.isStopped).toBe(true);
    expect(adapterHarness.renderedGraphInternalsFixture.pauseStates).toContain(
      true,
    );
    expect(
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot().isPaused,
    ).toBe(true);
  });

  test("sets the layout running again when a view asks it to resume", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const forceSimulation =
      adapterHarness.rendererSimulationFixture.createdSimulations.at(-1);
    adapterHarness.renderedGraphRuntime.setGraphLayoutPaused({
      loadGeneration: 1,
      isPaused: true,
    });

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        layout: "resume",
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    expect(forceSimulation.isStopped).toBe(false);
    expect(
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot().isPaused,
    ).toBe(false);
  });

  test("exports a styled clone framed on what the reader is looking at", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const liveSvgRoot =
      adapterHarness.graphContainerElement.querySelector("svg");
    liveSvgRoot.setAttribute("width", "1600");
    liveSvgRoot.setAttribute("height", "845");

    const renderedSvgSnapshot =
      adapterHarness.renderedGraphRuntime.createRenderedSvgSnapshot({
        loadGeneration: 1,
      });

    // A bare clone of the live SVG carries no appearance, because the
    // visualization is styled by a stylesheet. The export resolves those
    // styles and frames the clone on the viewport the reader is looking at.
    expect(renderedSvgSnapshot.detachedSvgRoot.getAttribute("viewBox")).toBe(
      "0 0 1600 845",
    );
    expect(renderedSvgSnapshot.detachedSvgRoot.getAttribute("width")).toBe(
      "1600",
    );
    expect(renderedSvgSnapshot.widthPx).toBe(1600);
    expect(renderedSvgSnapshot.heightPx).toBe(845);
    // The live SVG is never touched.
    expect(liveSvgRoot.getAttribute("viewBox")).toBeNull();
  });

  test("captures SVG through the renderer's temporary live-drawing boundary", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    let captures = 0;
    harness.renderedGraphInternalsFixture.withLiveSvgDrawing = (capture) => {
      captures++;
      const svg = harness.graphContainerElement.querySelector("svg");
      svg.setAttribute("data-live-export", "visible");
      try {
        return capture();
      } finally {
        svg.setAttribute("data-live-export", "restored");
      }
    };
    const snapshot = harness.renderedGraphRuntime.createRenderedSvgSnapshot({
      loadGeneration: 1,
    });
    expect(captures).toBe(1);
    expect(snapshot.detachedSvgRoot.getAttribute("data-live-export")).toBe(
      "visible",
    );
    expect(
      harness.graphContainerElement
        .querySelector("svg")
        .getAttribute("data-live-export"),
    ).toBe("restored");
  });

  test("asks the renderer to return the visualization to its defaults", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    const reset = adapterHarness.renderedGraphRuntime.resetVisualization();
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await reset;

    // The shared action restores drawing defaults through the native runtime.
    expect(
      adapterHarness.renderedGraphInternalsFixture.visualizationResets,
    ).toBe(1);
  });

  test("hands requested force distances to the renderer in pixels", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    adapterHarness.renderedGraphRuntime.setForceLayoutDistances({
      classDistancePx: 240,
    });

    expect(
      adapterHarness.renderedGraphInternalsFixture
        .requestedForceLayoutDistances,
    ).toEqual([{ classDistancePx: 240 }]);
  });

  test("hands a held zoom gesture to the renderer as start and stop", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    adapterHarness.renderedGraphRuntime.setContinuousZoom({
      zoomDirection: "out",
    });
    adapterHarness.renderedGraphRuntime.setContinuousZoom({
      zoomDirection: "none",
    });

    expect(
      adapterHarness.renderedGraphInternalsFixture.continuousZoomDirections,
    ).toEqual([-1, 0]);
  });

  test("builds the renderer graph root once and reloads it for later models", async () => {
    const adapterHarness = createAdapterHarness();

    // Only the renderer initializes its SVG root, and it must run before a
    // model is present so it constructs the container without parsing.
    await loadGeneration(adapterHarness, 1);

    expect(adapterHarness.renderedGraphInternalsFixture.callOrder).toEqual([
      "initializeSvgRoot",
      "load",
    ]);

    await loadGeneration(adapterHarness, 2);

    expect(adapterHarness.renderedGraphInternalsFixture.callOrder).toEqual([
      "initializeSvgRoot",
      "load",
      "load",
    ]);
  });

  test("clones the live SVG and strips interaction-only content from the clone", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);

    // The renderer owns the live tree: an SVG root inside the container that
    // carries interaction-only content the export must drop.
    const liveSvgRoot = adapterHarness.documentObject.createElementNS(
      SVG_NAMESPACE_IRI,
      "svg",
    );
    const interactionOnlyElement =
      adapterHarness.documentObject.createElementNS(SVG_NAMESPACE_IRI, "g");
    interactionOnlyElement.setAttribute("class", "vowl-interaction-only");
    liveSvgRoot.appendChild(interactionOnlyElement);
    adapterHarness.graphContainerElement.replaceChildren(liveSvgRoot);
    const liveChildCountBefore =
      adapterHarness.graphContainerElement.childNodes[0].childNodes.length;

    const renderedSvgSnapshot =
      adapterHarness.renderedGraphRuntime.createRenderedSvgSnapshot({
        loadGeneration: 1,
      });

    // The export serializes an SVG root, not the container that holds it.
    expect(renderedSvgSnapshot.detachedSvgRoot.tagName).toBe("svg");
    expect(renderedSvgSnapshot.detachedSvgRoot).not.toBe(liveSvgRoot);
    expect(renderedSvgSnapshot.detachedSvgRoot.parentNode).toBeNull();
    expect(
      renderedSvgSnapshot.detachedSvgRoot.querySelectorAll(
        ".vowl-interaction-only",
      ),
    ).toEqual([]);
    expect(
      adapterHarness.graphContainerElement.childNodes[0].childNodes.length,
    ).toBe(liveChildCountBefore);
    expect(
      adapterHarness.graphContainerElement.querySelectorAll(
        ".vowl-interaction-only",
      ).length,
    ).toBe(1);
  });

  test("names no user-interface identifier in its source", () => {
    const adapterSource = readFileSync(
      fileURLToPath(ADAPTER_MODULE_URL),
      "utf8",
    );

    for (const forbiddenIdentifier of [
      "sidebar",
      "searchMenu",
      "exportMenu",
      "ontologyMenu",
      "loadingModule",
      "warningModule",
      "directInputModule",
      "zoomSlider",
    ]) {
      expect(adapterSource).not.toMatch(
        new RegExp(
          `(?<![A-Za-z0-9_$])${forbiddenIdentifier}(?![A-Za-z0-9_$])`,
          "u",
        ),
      );
    }
  });

  test("applies a requested view to the renderer as one recomputation", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;
    const updateCountBefore = internals.updateCallCount;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        filters: { datatypes: "hide" },
        language: "en",
        viewport: "zoom-and-center",
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // "hide" activates the renderer's datatype filter.
    expect(internals.filterModules.datatypes.enabled()).toBe(true);
    expect(internals.appliedLanguages).toEqual(["en"]);
    // Filter and language changes recompute the graph once.
    expect(internals.updateCallCount).toBe(updateCountBefore + 1);
    expect(internals.relocationRequests).toBe(1);
  });

  test("lays out every drawn node when several share one ontology IRI", async () => {
    const adapterHarness = createAdapterHarness();
    const request = replacementRequest(1);
    request.drawing.edges = [];
    request.drawing.labels = [];
    request.drawing.applicationBindings =
      request.drawing.applicationBindings.slice(0, 2);
    for (const [index, node] of request.drawing.nodes.entries()) {
      node.principal.iri = "http://www.w3.org/2002/07/owl#Thing";
      request.drawing.applicationBindings[index].semanticReferences = [
        { kind: "class", iri: node.principal.iri },
      ];
    }
    // One entity can own several drawn occurrences.
    const replacementPromise =
      adapterHarness.renderedGraphRuntime.replaceCanonicalDrawing(request, {});
    adapterHarness.renderedGraphTestHarness.completeInitialPaint(1);
    await replacementPromise;

    const layoutSnapshot =
      adapterHarness.renderedGraphRuntime.readGraphLayoutSnapshot();

    expect(layoutSnapshot.layoutElementPositions).toHaveLength(2);
  });

  test("brings the focused elements into view by their renderer ids", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        focus: [{ kind: "class", iri: "https://example.test/Person" }],
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // The reference names the ontology element; the runtime resolves it to the
    // drawn node the renderer knows. Highlighting does not move the viewport.
    expect(internals.highlightedElementIds).toEqual([["Person"]]);
    expect(internals.locateRequests).toBe(0);
  });

  test("canonical endpoint gestures carry exact semantic targets and their revision", async () => {
    const harness = createAdapterHarness();
    const runtime = harness.renderedGraphRuntime;
    const events = [];
    runtime.subscribeToRenderedGraphEvents((event) => events.push(event));
    const target = (recordToken) => ({ loadGeneration: 2, recordToken });
    const drawing = {
      nodes: [{ occurrence: "node" }],
      edges: [],
      labels: [{ occurrence: "label" }],
      camera: { center: { x: 0, y: 0 }, zoom: 1 },
      applicationBindings: ["node", "label"].map((occurrence, index) => ({
        occurrence,
        positionable: true,
        runtimeReference: {
          loadGeneration: 2,
          occurrenceId: `occurrence-${index + 1}`,
        },
        semanticReferences: [],
        recordTargets: [target(index + 1)],
      })),
    };
    const mounting = runtime.replaceCanonicalDrawing({
      loadGeneration: 2,
      documentRevision: 3,
      drawing,
      layout: "pause",
    });
    harness.renderedGraphTestHarness.completeInitialPaint(2);
    await mounting;
    const port = harness.renderedGraphInternalsFixture.installedEventPort;
    port.publishRecordEndpointEdit("label", "range", "node", {
      xPx: 0,
      yPx: 20,
    });
    expect(events.at(-1)).toEqual({
      kind: "record-endpoint-edit-requested",
      loadGeneration: 2,
      payload: {
        recordTarget: target(2),
        nodeTarget: target(1),
        endpoint: "range",
        documentRevision: 3,
        labelPosition: { xPx: 0, yPx: 20 },
      },
    });
    port.publishRecordEndpointEdit("label", "range", "missing", {
      xPx: 0,
      yPx: 20,
    });
    expect(events.at(-1).payload.warningCode).toBe("EDITOR_TARGET_AMBIGUOUS");
    port.publishRecordLabelEdit("node", "Renamed", true);
    expect(events.at(-1)).toMatchObject({
      kind: "record-label-edit-requested",
      payload: {
        recordTarget: target(1),
        text: "Renamed",
        deriveIriFromLabel: true,
        documentRevision: 3,
      },
    });
    port.publishRecordDeletion("node");
    expect(events.at(-1)).toMatchObject({
      kind: "record-deletion-requested",
      payload: { recordTarget: target(1), documentRevision: 3 },
    });
    port.publishSemanticCreation({
      type: "owl:datatypeProperty",
      from: "node",
      datatype: "owl:real",
      position: { x: 5, y: 6 },
    });
    expect(events.at(-1)).toEqual({
      kind: "semantic-creation-requested",
      loadGeneration: 2,
      payload: {
        type: "owl:datatypeProperty",
        fromTarget: target(1),
        toTarget: null,
        datatype: "owl:real",
        position: { x: 5, y: 6 },
        documentRevision: 3,
      },
    });
    port.publishSemanticCreation({
      type: "owl:datatypeProperty",
      from: "missing",
      datatype: "owl:real",
      position: { x: 5, y: 6 },
    });
    expect(events.at(-1).kind).toBe("render-warning-raised");
    runtime.dispose();
  });

  test("canonical mounts and revisions retain exact document context and reject stale updates", async () => {
    const harness = createAdapterHarness();
    const {
      renderedGraphRuntime: runtime,
      renderedGraphInternalsFixture: native,
    } = harness;
    jest.spyOn(native, "load");
    const drawing = {
      nodes: [],
      edges: [],
      labels: [],
      camera: { center: { x: 0, y: 0 }, zoom: 1 },
      labelSelection: { mode: "language", range: "de" },
    };
    const mounting = runtime.replaceCanonicalDrawing({
      loadGeneration: 2,
      documentRevision: 0,
      drawing,
      layout: "pause",
    });
    expect(() => runtime.readCanonicalDrawingState()).toThrow();
    drawing.nodes.push({ occurrence: "caller-mutation" });
    harness.renderedGraphTestHarness.completeInitialPaint(2);
    await mounting;
    expect(native.load).toHaveBeenCalledWith(
      2,
      expect.objectContaining({
        canonicalDrawing: expect.objectContaining({ nodes: [] }),
        isPaused: true,
      }),
    );
    const mountedDrawing = native.load.mock.calls.at(-1)[1].canonicalDrawing;
    expect(Object.isFrozen(mountedDrawing)).toBe(true);
    expect(Object.isFrozen(mountedDrawing.nodes)).toBe(true);
    expect(Object.isFrozen(mountedDrawing.camera.center)).toBe(true);
    expect(runtime.readCanonicalDrawingState()).toMatchObject({
      loadGeneration: 2,
      documentRevision: 0,
    });
    expect(runtime.readVisualizationView().language).toBe("de");
    drawing.labelSelection = { mode: "iri" };
    expect(() =>
      runtime.applyCanonicalDrawingRevision({
        loadGeneration: 2,
        baseRevision: 1,
        documentRevision: 2,
        drawing,
      }),
    ).toThrow();
    expect(native.applyCanonicalDrawingRevision).not.toHaveBeenCalled();
    native.applyCanonicalDrawingRevision.mockImplementationOnce(() => {
      throw new Error("invalid drawing");
    });
    expect(() =>
      runtime.applyCanonicalDrawingRevision({
        loadGeneration: 2,
        baseRevision: 0,
        documentRevision: 1,
        drawing,
      }),
    ).toThrow("invalid drawing");
    expect(runtime.readCanonicalDrawingState().documentRevision).toBe(0);
    expect(runtime.readVisualizationView().language).toBe("de");
    runtime.applyCanonicalDrawingRevision({
      loadGeneration: 2,
      baseRevision: 0,
      documentRevision: 1,
      drawing,
    });
    const revisedDrawing =
      native.applyCanonicalDrawingRevision.mock.calls.at(-1)[0];
    expect(revisedDrawing).not.toBe(drawing);
    expect(Object.isFrozen(revisedDrawing.nodes)).toBe(true);
    expect(Object.isFrozen(revisedDrawing.camera.center)).toBe(true);
    expect(runtime.readCanonicalDrawingState().documentRevision).toBe(1);
    expect(runtime.readVisualizationView().language).toBe("IRI-based");
    native.applyCanonicalDrawingRevision.mockImplementationOnce(() => {
      const error = new Error("drawing recovery failed");
      error.code = "CANONICAL_DRAWING_RECOVERY_FAILED";
      throw error;
    });
    expect(() =>
      runtime.applyCanonicalDrawingRevision({
        loadGeneration: 2,
        baseRevision: 1,
        documentRevision: 2,
        drawing,
      }),
    ).toThrow("drawing recovery failed");
    expect(() => runtime.readCanonicalDrawingState()).toThrow();
    runtime.clearRenderedGraph();
    expect(() => runtime.readCanonicalDrawingState()).toThrow();
    runtime.dispose();
  });

  test("focus distinguishes a class and property sharing an IRI", async () => {
    const harness = createAdapterHarness();
    const iri = "urn:punned";
    const request = replacementRequest(1);
    request.drawing.nodes[0].principal.iri = iri;
    request.drawing.labels[0].principal.iri = iri;
    request.drawing.applicationBindings[0].semanticReferences = [
      { kind: "class", iri },
    ];
    request.drawing.applicationBindings[2].semanticReferences = [
      { kind: "property", iri },
    ];
    const replacing =
      harness.renderedGraphRuntime.replaceCanonicalDrawing(request);
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await replacing;
    for (const [kind, rendererId] of [
      ["class", "Person"],
      ["property", "knows"],
    ]) {
      const applying = harness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        focus: [{ kind, iri }],
      });
      harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
      await applying;
      expect([
        ...harness.renderedGraphInternalsFixture.currentHighlightIds,
      ]).toEqual([rendererId]);
    }
  });

  test("focus includes every matching binding once per target and retires the index on revision", async () => {
    const harness = createAdapterHarness();
    const runtime = harness.renderedGraphRuntime;
    const renderer = harness.renderedGraphInternalsFixture;
    const request = replacementRequest(1);
    const { applicationBindings } = request.drawing;
    const coarse = { kind: "property", iri: "urn:p" };
    const object = { ...coarse, roleKind: "object-property" };
    const data = { ...coarse, roleKind: "data-property" };
    applicationBindings[2].semanticReferences = [object, object];
    applicationBindings[3].semanticReferences = [object, data];
    const mounting = runtime.replaceCanonicalDrawing(request);
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await mounting;
    const focus = (references) =>
      runtime.setVisualizationFocus({ loadGeneration: 1, focus: references });
    focus([data, object]);
    expect(renderer.highlightedElementIds.at(-1)).toEqual([
      "edge:knows",
      "knows",
      "edge:knows",
    ]);
    const resets = renderer.highlightResets;
    expect(() => focus([object, coarse])).toThrow(
      expect.objectContaining({ code: "ELEMENT_AMBIGUOUS" }),
    );
    expect(renderer.highlightResets).toBe(resets);
    applicationBindings[3].semanticReferences = [];
    runtime.applyCanonicalDrawingRevision({
      loadGeneration: 1,
      baseRevision: 0,
      documentRevision: 1,
      drawing: request.drawing,
    });
    focus([coarse]);
    expect(renderer.highlightedElementIds.at(-1)).toEqual(["knows"]);
    runtime.dispose();
  });

  test("replaces focus membership and reapplies retained focus after a language redraw", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const internals = harness.renderedGraphInternalsFixture;
    async function apply(view) {
      const applying = harness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        ...view,
      });
      harness.renderedGraphTestHarness.completeVisualizationViewApplication(1);
      return applying;
    }
    await apply({
      focus: [{ kind: "class", iri: "https://example.test/Person" }],
    });
    await apply({
      focus: [{ kind: "property", iri: "https://example.test/knows" }],
    });
    expect([...internals.currentHighlightIds]).toEqual(["knows"]);
    // The production language redraw clears its old DOM halos. This fixture
    // models that observed behavior; the native SVG reproduction is retained.
    const language = internals.language;
    internals.language = (nextLanguage) => {
      if (nextLanguage !== undefined) {
        internals.currentHighlightIds.clear();
      }
      return language(nextLanguage);
    };
    const result = await apply({ language: "de" });
    expect([...internals.currentHighlightIds]).toEqual(["knows"]);
    expect(result.appliedVisualizationView.focus).toEqual([
      { kind: "property", iri: "https://example.test/knows" },
    ]);
  });

  test("captures detached drawing geometry in the current viewport and fences its generation", async () => {
    const harness = createAdapterHarness();
    await loadGeneration(harness, 1);
    const internals = harness.renderedGraphInternalsFixture;
    const node = {
      x: 10,
      y: 20,
      labelForCurrentLanguage: () => "Person",
      type: () => "owl:Class",
      attributes: () => [],
      backgroundColor: () => "#acf",
      actualRadius: () => 50,
    };
    internals.graphNodeElements = () => ({ each: (visit) => visit(node) });
    internals.scaleFactor = () => 0.5;
    internals.translation = () => [40, -20];
    const svgRoot = harness.graphContainerElement.querySelector("svg");
    svgRoot.getBoundingClientRect = () => ({ left: 0, top: 0 });
    svgRoot.querySelectorAll = () => [
      {
        closest: () => null,
        getBoundingClientRect: () => ({
          left: 20,
          top: -35,
          right: 70,
          bottom: 15,
        }),
      },
    ];
    const snapshot = harness.renderedGraphRuntime.createRenderedDrawingSnapshot(
      { loadGeneration: 1 },
    );
    expect(snapshot.bounds.leftPx).toBe(-40);
    expect(snapshot.bounds.topPx).toBe(40);
    expect(snapshot.nodes[0]).toMatchObject({
      x: 10,
      y: 20,
      label: "Person",
      backgroundColor: "#aaccff",
      widthPx: 100,
    });
    node.x = 1000;
    expect(snapshot.nodes[0].x).toBe(10);
    expect(Object.isFrozen(snapshot.nodes[0])).toBe(true);
    expect(() =>
      harness.renderedGraphRuntime.createRenderedDrawingSnapshot({
        loadGeneration: 2,
      }),
    ).toThrow();
  });

  test("advances the viewport to the next focused element on request", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        viewport: "focus-next",
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // Locating is its own action, so it neither re-highlights nor refits.
    expect(internals.locateRequests).toBe(1);
    expect(internals.relocationRequests).toBe(0);
    expect(internals.highlightedElementIds).toEqual([]);
  });

  test("clears the highlight when the focus becomes empty", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        focus: [],
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // Nothing is selected, so nothing should still be pulsing.
    expect(internals.highlightResets).toBe(1);
    expect(internals.highlightedElementIds).toEqual([]);
    expect(internals.locateRequests).toBe(0);
  });

  test("publishes a renderer selection as ontology element references", async () => {
    const adapterHarness = createAdapterHarness();
    const publishedEvents = [];
    adapterHarness.renderedGraphRuntime.subscribeToRenderedGraphEvents(
      (renderedGraphEvent) => publishedEvents.push(renderedGraphEvent),
    );
    await loadGeneration(adapterHarness, 1);

    adapterHarness.renderedGraphTestHarness.reportRenderedElementSelection([
      "Person",
    ]);

    // The renderer speaks in its own element ids; the runtime translates.
    const selectionEvents = publishedEvents.filter(
      (renderedGraphEvent) =>
        renderedGraphEvent.kind === "rendered-element-selection-changed",
    );
    expect(selectionEvents).toHaveLength(1);
    expect(
      selectionEvents[0].payload.selectedOntologyElementReferences,
    ).toEqual([{ kind: "class", iri: "https://example.test/Person" }]);
  });

  test("publishes an empty selection when the renderer reports none", async () => {
    const adapterHarness = createAdapterHarness();
    const publishedEvents = [];
    adapterHarness.renderedGraphRuntime.subscribeToRenderedGraphEvents(
      (renderedGraphEvent) => publishedEvents.push(renderedGraphEvent),
    );
    await loadGeneration(adapterHarness, 1);

    adapterHarness.renderedGraphTestHarness.reportRenderedElementSelection([]);

    const selectionEvents = publishedEvents.filter(
      (renderedGraphEvent) =>
        renderedGraphEvent.kind === "rendered-element-selection-changed",
    );
    expect(
      selectionEvents[0].payload.selectedOntologyElementReferences,
    ).toEqual([]);
  });

  test("observes only the selected occurrence, caches repetition counts and never changes the drawing", async () => {
    const harness = createAdapterHarness();
    const runtime = harness.renderedGraphRuntime;
    const native = harness.renderedGraphInternalsFixture;
    const request = canonicalRuntimeRequestFixture(1);
    request.drawing.nodes.push({
      ...request.drawing.nodes[0],
      occurrence: "Person-again",
    });
    request.drawing.applicationBindings.push({
      ...request.drawing.applicationBindings[0],
      occurrence: "Person-again",
      runtimeReference: {
        loadGeneration: 1,
        occurrenceId: "occurrence-repeat",
      },
    });
    // An edge can carry this identity for highlighting but has no node footprint.
    request.drawing.applicationBindings[3].semanticReferences =
      request.drawing.applicationBindings[0].semanticReferences;
    const mounting = runtime.replaceCanonicalDrawing(request);
    harness.renderedGraphTestHarness.completeInitialPaint(1);
    await mounting;
    const geometry = {
      xPx: 80,
      yPx: 90,
      widthPx: 70,
      heightPx: 70,
      shape: "ellipse",
    };
    native.readOccurrenceGeometry = jest.fn(() => geometry);
    const before = runtime.readCanonicalDrawingState();
    const events = [];
    runtime.subscribeToRenderedGraphEvents((event) => events.push(event));
    harness.renderedGraphTestHarness.reportRenderedElementSelection(["Person"]);
    expect(runtime.readSelectedOccurrenceObservation()).toEqual({
      ...geometry,
      loadGeneration: 1,
      documentRevision: 0,
      reference: { loadGeneration: 1, occurrenceId: "occurrence-1" },
      coordinateSpace: "graph-viewport-css-pixels",
      occurrenceCount: 2,
    });
    native.readOccurrenceGeometry.mockClear();
    for (let i = 0; i < 100; i++) {
      native.installedEventPort.publishSelectedOccurrenceGeometry();
    }
    expect(native.readOccurrenceGeometry).toHaveBeenCalledTimes(100);
    expect(
      native.readOccurrenceGeometry.mock.calls.every(([id]) => id === "Person"),
    ).toBe(true);
    expect(
      events.filter(
        (event) => event.kind === "selected-occurrence-geometry-changed",
      ),
    ).toHaveLength(1);
    expect(runtime.readCanonicalDrawingState()).toEqual(before);
    geometry.xPx++;
    native.installedEventPort.publishSelectedOccurrenceGeometry();
    expect(events.at(-1).payload.observation.xPx).toBe(81);
    harness.renderedGraphTestHarness.reportRenderedElementSelection([
      "Person-again",
    ]);
    expect(
      runtime.readSelectedOccurrenceObservation().reference.occurrenceId,
    ).toBe("occurrence-repeat");
    harness.renderedGraphTestHarness.reportRenderedElementSelection([]);
    expect(runtime.readSelectedOccurrenceObservation()).toBeNull();
    expect(events.at(-1).payload.observation).toBeNull();
    runtime.dispose();
  });

  test("does not recompute the graph when only the focus changes", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;
    const updateCountBefore = internals.updateCallCount;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        focus: [{ kind: "class", iri: "https://example.test/Person" }],
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    // Recomputing restarts the force simulation, which would move every node
    // just because the reader highlighted something.
    expect(internals.updateCallCount).toBe(updateCountBefore);
  });

  test("does not recompute the graph when the focus is cleared", async () => {
    const adapterHarness = createAdapterHarness();
    await loadGeneration(adapterHarness, 1);
    const internals = adapterHarness.renderedGraphInternalsFixture;
    const updateCountBefore = internals.updateCallCount;

    const viewApplication =
      adapterHarness.renderedGraphRuntime.applyVisualizationView({
        loadGeneration: 1,
        focus: [],
      });
    adapterHarness.renderedGraphTestHarness.completeVisualizationViewApplication(
      1,
    );
    await viewApplication;

    expect(internals.updateCallCount).toBe(updateCountBefore);
    expect(internals.highlightResets).toBe(1);
  });
});
