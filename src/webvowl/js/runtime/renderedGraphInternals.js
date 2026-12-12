import { namespaces } from "vowl";
import { createBackgroundSelectionGesture } from "./backgroundSelectionGesture.js";
import { createRenderedGraphPanCache } from "./renderedGraphPanCache.js";
import { createSelectedOccurrenceExpansion } from "./selectedOccurrenceExpansion.js";
import * as d3 from "d3";
import { createLegacyForceSimulation } from "./legacyForceSimulation.js";
import { projectLegacyLabelPosition } from "./legacyForceProjection.js";
import { spaceInitialNodeFootprints } from "./initialTreeLayout.js";
import { createLinkCreator as createLinkCreatorModule } from "../parsing/linkCreator.js";
import { createElementTools as createElementToolsModule } from "../../../shared/js/util/elementTools.js";
import { createNodeMap as createNodePrototypeMapModule } from "../elements/nodes/nodeMap.js";
import { createPropertyMap as createPropertyPrototypeMapModule } from "../elements/properties/propertyMap.js";
import { createOntologyEditingState } from "../../../shared/js/ontologyEditingState.js";
import { createRenderedGraphSettings } from "./renderedGraphSettings.js";
import { RENDERED_GRAPH_CONFIGURATION_DEFAULTS } from "./renderedGraphConfiguration.js";
import {
  createCanonicalRenderElements,
  installCanonicalRenderPlacements,
} from "../parsing/canonicalRenderElements.js";
import {
  canReuseCanonicalDrawing,
  readDrawingPresentation,
} from "./canonicalDrawingReuse.js";
import { createClassDragger } from "../classDragger.js";
import { createRangeDragger } from "../rangeDragger.js";
import { createDomainDragger } from "../domainDragger.js";
import { createShadowClone } from "../shadowClone.js";
import { nextContinuousZoomScale } from "../../../shared/js/util/continuousZoomRamp.js";
import { createFocuser } from "../../../shared/js/modules/focuser.js";
import { createPickAndPin } from "../../../shared/js/modules/pickAndPin.js";
import { createColorExternalsSwitch } from "./colorExternalsSwitch.js";
import { createCompactNotationSwitch } from "../../../shared/js/modules/compactNotationSwitch.js";
import { createDatatypeFilter } from "../../../shared/js/modules/datatypeFilter.js";
import { createDisjointFilter } from "../../../shared/js/modules/disjointFilter.js";
import { createEmptyLiteralFilter } from "../../../shared/js/modules/emptyLiteralFilter.js";
import { createNodeScalingSwitch } from "../../../shared/js/modules/nodeScalingSwitch.js";
import { createObjectPropertyFilter } from "../../../shared/js/modules/objectPropertyFilter.js";
import { createSetOperatorFilter } from "../../../shared/js/modules/setOperatorFilter.js";
import { createStatistics } from "../../../shared/js/modules/statistics.js";
import { createSubclassFilter } from "../../../shared/js/modules/subclassFilter.js";
import { createMath as createMathModule } from "../../../shared/js/util/math.js";
import { withTextLayoutBatch } from "../../../shared/js/util/textLayoutBatch.js";
import { createTextTools } from "../../../shared/js/util/textTools.js";
const math = createMathModule();
const linkCreator = createLinkCreatorModule();
const elementTools = createElementToolsModule();
const textTools = createTextTools();
const DRAG_ACTIVATION_DISTANCE_PX = 6;
// add some maps for nodes and properties -- used for object generation
const nodePrototypeMap = createNodePrototypeMapModule();
const propertyPrototypeMap = createPropertyPrototypeMapModule();

function finiteNumber(value) {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeZoom(value, minimum, maximum) {
  const zoom = finiteNumber(value);
  const min = finiteNumber(minimum);
  const max = finiteNumber(maximum);
  if (zoom === undefined || zoom <= 0) {
    return undefined;
  }
  if (min !== undefined && zoom < min) {
    return min;
  }
  if (max !== undefined && zoom > max) {
    return max;
  }
  return zoom;
}

function normalizeTranslation(value) {
  if (
    !value ||
    typeof value === "string" ||
    typeof value.length !== "number" ||
    value.length < 2
  ) {
    return undefined;
  }
  const x = finiteNumber(value[0]);
  const y = finiteNumber(value[1]);
  return x === undefined || y === undefined ? undefined : [x, y];
}

function normalizeViewport(zoom, translation, minimum, maximum) {
  const normalizedZoom = normalizeZoom(zoom, minimum, maximum);
  const normalizedTranslation = normalizeTranslation(translation);
  if (normalizedZoom === undefined || normalizedTranslation === undefined) {
    return undefined;
  }
  return { zoom: normalizedZoom, translation: normalizedTranslation };
}

function toSvgTransform(zoom, translation) {
  const viewport = normalizeViewport(zoom, translation);
  if (!viewport) {
    return undefined;
  }
  return (
    "translate(" +
    viewport.translation[0] +
    "," +
    viewport.translation[1] +
    ")scale(" +
    viewport.zoom +
    ")"
  );
}

const viewportTransform = Object.freeze({
  finiteNumber,
  normalizeTranslation,
  normalizeViewport,
  normalizeZoom,
  toSvgTransform,
});

function isFinitePoint(point) {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

const svgRenderingGuard = Object.freeze({
  isFinitePoint,
  setTransform(element, point, offset) {
    if (!isFinitePoint(point) || (offset && !isFinitePoint(offset))) {
      return false;
    }

    const offsetX = offset ? offset.x : 0;
    const offsetY = offset ? offset.y : 0;
    const x = point.x + offsetX;
    const y = point.y + offsetY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return false;
    }

    const transforms = element.transform?.baseVal;
    if (
      transforms?.numberOfItems === 1 &&
      Number.isFinite(Math.fround(x)) &&
      Number.isFinite(Math.fround(y))
    ) {
      // Read the live item: replacement drawing or attribute writes can detach
      // an earlier item. The native API takes finite single-precision values.
      const transform = transforms.getItem(0);
      if (
        transform.type !== transform.SVG_TRANSFORM_TRANSLATE ||
        transform.matrix.e !== Math.fround(x) ||
        transform.matrix.f !== Math.fround(y)
      ) {
        transform.setTranslate(x, y);
      }
    } else {
      const value = "translate(" + x + "," + y + ")";
      if (element.getAttribute("transform") !== value) {
        element.setAttribute("transform", value);
      }
    }
    return true;
  },
  setCurvePath(element, points, tension) {
    const path = math.tryCalculateCurvePath(points, tension);
    if (path === undefined) {
      return false;
    }

    // A paused drag changes only its incident geometry. Rewriting equal paths
    // invalidates the entire SVG drawing even when the other links stay still.
    if (element.getAttribute("d") !== path) {
      element.setAttribute("d", path);
    }
    return true;
  },
  setLinePath(element, start, end) {
    if (!isFinitePoint(start) || !isFinitePoint(end)) {
      return false;
    }
    const path = `M${start.x},${start.y} L${end.x},${end.y}`;
    if (element.getAttribute("d") !== path) {
      element.setAttribute("d", path);
    }
    return true;
  },
});

function createInvalidGeometryReporter(raiseRenderWarning) {
  let episodeActive = false;

  return function (skippedUpdates) {
    if (skippedUpdates === 0) {
      episodeActive = false;
      return;
    }
    if (episodeActive) {
      return;
    }

    episodeActive = true;
    raiseRenderWarning(
      "NON_FINITE_GEOMETRY",
      `Skipped ${skippedUpdates} update${
        skippedUpdates === 1 ? "" : "s"
      } with non-finite geometry.`,
    );
  };
}

function measureViewportElement(element, fallbackWidth, fallbackHeight) {
  const normalizedFallbackWidth = finiteNumber(fallbackWidth);
  const normalizedFallbackHeight = finiteNumber(fallbackHeight);
  const fallback = {
    width: normalizedFallbackWidth > 0 ? normalizedFallbackWidth : 0,
    height: normalizedFallbackHeight > 0 ? normalizedFallbackHeight : 0,
  };
  if (!element) {
    return fallback;
  }

  const elementRect =
    typeof element.getBoundingClientRect === "function"
      ? element.getBoundingClientRect()
      : {};
  const clientWidth = finiteNumber(element.clientWidth);
  const clientHeight = finiteNumber(element.clientHeight);
  const rectWidth = finiteNumber(elementRect.width);
  const rectHeight = finiteNumber(elementRect.height);

  return {
    width:
      clientWidth > 0
        ? clientWidth
        : rectWidth > 0
          ? rectWidth
          : fallback.width,
    height:
      clientHeight > 0
        ? clientHeight
        : rectHeight > 0
          ? rectHeight
          : fallback.height,
  };
}

function createGraph(
  graphContainerElement,
  configuration = RENDERED_GRAPH_CONFIGURATION_DEFAULTS,
  // The application's slot for the selected occurrence's in-place expansion.
  // Without one, selection behaves as before and nothing is expanded.
  { selectedOccurrenceExpansionElement } = {},
) {
  const graph = new EventTarget();
  const reportInvalidGeometry = createInvalidGeometryReporter(
    (warningCode, message) => graph.raiseRenderWarning(warningCode, message),
  );
  const CARDINALITY_HDISTANCE = 20;
  const CARDINALITY_VDISTANCE = 10;
  const renderedGraphSettings = createRenderedGraphSettings();
  for (const [name, value] of Object.entries(configuration)) {
    renderedGraphSettings[
      name === "widthPx" ? "width" : name === "heightPx" ? "height" : name
    ](value);
  }
  const filterModules = [
    ["literalFilter", createEmptyLiteralFilter()],
    [null, createStatistics()],
    ["datatypeFilter", createDatatypeFilter()],
    ["objectPropertyFilter", createObjectPropertyFilter()],
    ["subclassFilter", createSubclassFilter()],
    ["disjointPropertyFilter", createDisjointFilter()],
    ["setOperatorFilter", createSetOperatorFilter()],
    ["nodeScalingModule", createNodeScalingSwitch(graph)],
    ["compactNotationModule", createCompactNotationSwitch(graph)],
    ["colorExternalsModule", createColorExternalsSwitch(graph)],
  ];
  for (const [setting, module] of filterModules) {
    renderedGraphSettings.filterModules().push(module);
    if (setting !== null) {
      renderedGraphSettings[setting](module);
    }
  }
  // Focus and pinning last only as long as this mount, so the renderer builds
  // them rather than accepting them from the application. The selection they
  // respond to is published as a fact and reaches the interface through
  // controller state.
  const focuser = createFocuser(graph);
  const pickAndPin = createPickAndPin();
  renderedGraphSettings.focuserModule(focuser);
  renderedGraphSettings.pickAndPinModule(pickAndPin);
  graph.addEventListener("elementfocused", (focusEvent) =>
    focuser.handle(focusEvent.detail.element),
  );
  const ontologyEditingState = createOntologyEditingState();
  let language = "default";
  let paused = false;
  // Container for visual elements
  let graphContainer;
  let panCache;
  let selectedOccurrenceExpansion;
  let nodeContainer;
  let labelContainer;
  let cardinalityContainer;
  let linkContainer;
  let markerContainer;
  let draggerPathLayer;
  // Visual elements
  let nodeElements;
  let initialLoad = true;
  let updateRenderingDuringSimulation = false;
  let labelGroupElements;
  let linkGroups;
  let linkPathElements;
  let cardinalityElements;
  // Internal data
  let classNodes;
  let labelNodes;
  let invalidProjectedLabels;
  let links;
  let properties;
  let unfilteredData;
  let canonicalElements;
  let acceptedDrawing;
  let drawingPresentation;
  let liveCanonicalPrimitives = new Set();
  let liveNodesById = new Map();
  let liveLabelsById = new Map();
  // Graph behaviour
  let force;

  let dragBehaviour;
  let renderInteractionEpoch = 0;
  let hasActiveRenderInteractions = true;
  let activeMouseDrag;
  let activeMousePan;
  const activeDragIdentifiers = new Set();
  const dragIntents = new Map();
  let zoomFactor = 1.0;
  let centerGraphViewOnLoad = false;
  let transformAnimation = false;
  let graphTranslation = [0, 0];
  let pulseNodeIds = [];
  // The element ids the runtime last reported as highlighted.
  let highlightedElementIds = [];
  let nodeArrayForPulse = [];
  let nodeMap = [];
  let locationId = 0;
  let defaultZoom = 1.0;
  const defaultTargetZoom = 0.8;
  let touchDevice = false;
  let occludedLeftWidthPx = 0;
  let hasMeasuredViewport = false;
  let last_canvas_touch_time = 0;
  let last_element_tap_time = 0;
  let originalD3_dblClickFunction = null;
  let originalD3_touchZoomFunction = null;

  // editing elements
  let deleteGroupElement;
  let addDataPropertyGroupElement;
  let editContainer;
  let draggerLayer = null;
  const draggerObjectsArray = [];
  let delayedHider;
  let hoveredNodeElement = null;
  let hoveredPropertyElement = null;
  let draggingStarted = false;
  let frozenDomainForPropertyDragger;
  let frozenRangeForPropertyDragger;

  let eP = 0; // id for new properties
  let eN = 0; // id for new Nodes
  let editMode = ontologyEditingState.initialConfig().editorMode === "true";
  let finishedLoadingSequence = false;

  let ignoreOtherHoverEvents = false;
  let forceNotZooming = false;
  let now;
  let then; // used for fps computation
  let showFPS = false;
  let seenEditorHint = false;

  let zoom;
  let pendingViewportTransitionCount = 0;
  let renderedGraphEventPort = {
    // Nothing is renderable until a model has been placed. This replaces the
    // former question to the loading presentation about whether a load
    // succeeded, which the renderer must not ask.
    isOntologyRenderable: () => canonicalElements !== undefined,
    hasMissingImports: () => false,
    publishRenderProgress: () => undefined,
    publishRenderWarning: () => undefined,
    publishRenderedElementSelection: () => undefined,
    publishSelectedOccurrenceGeometry: () => undefined,
    publishViewportChange: () => undefined,
    publishEditorModeChange: () => undefined,
    publishRecordLabelEdit: () => undefined,
  };

  // Several animated zoom paths set the transform through a d3 transition and
  // never pass through updateViewportState, so every one of them reports here.
  // A duplicate fact costs nothing: the presentation compares by value.
  function reportViewportChanged() {
    renderedGraphEventPort.publishViewportChange(
      zoomFactor,
      graphTranslation[0],
      graphTranslation[1],
    );
    renderedGraphEventPort.publishSelectedOccurrenceGeometry?.();
  }

  function syncZoomState() {
    const svgNode =
      graphContainer && graphContainer.node()
        ? graphContainer.node().parentNode
        : null;
    if (svgNode) {
      svgNode.__zoom = d3.zoomIdentity
        .translate(graphTranslation[0], graphTranslation[1])
        .scale(zoomFactor);
    }
  }

  function updateViewportState(translation, scale, synchronize = true) {
    // Interactive zoom still has its configured extent. Restoring an admitted
    // canonical camera must not silently clamp its saved positive finite scale.
    const normalized = viewportTransform.normalizeViewport(
      scale,
      translation,
      canonicalElements ? undefined : renderedGraphSettings.minMagnification(),
      canonicalElements ? undefined : renderedGraphSettings.maxMagnification(),
    );
    if (!normalized) {
      return false;
    }
    graphTranslation = normalized.translation;
    zoomFactor = normalized.zoom;
    if (synchronize) {
      syncZoomState();
    }
    // Every viewport change passes through here, whether a control asked for
    // it or the reader panned and zoomed on the visualization itself, so this
    // is the one place the fact is reported.
    reportViewportChanged();
    return true;
  }

  function viewportTransformString() {
    return (
      viewportTransform.toSvgTransform(zoomFactor, graphTranslation) ||
      "translate(0,0)scale(1)"
    );
  }
  const NodePrototypeMap = createLowerCasePrototypeMap(nodePrototypeMap);
  const PropertyPrototypeMap =
    createLowerCasePrototypeMap(propertyPrototypeMap);
  const classDragger = createClassDragger(graph);
  const rangeDragger = createRangeDragger(graph);
  const domainDragger = createDomainDragger(graph);
  const shadowClone = createShadowClone(graph);

  graph.math = function () {
    return math;
  };
  /** --------------------------------------------------------- **/
  /** -- getter and setter definitions                       -- **/
  /** --------------------------------------------------------- **/
  graph.isEditorMode = function () {
    return editMode;
  };

  graph.ontologyEditingState = function () {
    return ontologyEditingState;
  };

  graph.scaleFactor = function () {
    return zoomFactor;
  };
  graph.translation = function () {
    return graphTranslation;
  };

  // Returns the visible nodes
  graph.graphNodeElements = function () {
    return nodeElements;
  };
  // Returns the visible Label Nodes
  graph.graphLabelElements = function () {
    return labelNodes;
  };

  graph.graphLinkElements = function () {
    return links;
  };

  // A held zoom control reports a direction and, later, that the gesture
  // ended. The ramp lives here because the viewport is renderer-owned; the
  // control used to run this loop itself and write a magnification across the
  // seam on every animation frame.
  const NOMINAL_FRAME_DURATION_MS = 1000 / 60;
  const MAXIMUM_FRAME_DURATION_MS = 100;
  let continuousZoomDirection = 0;
  let continuousZoomFrame;
  let continuousZoomPreviousFrameTime;

  function stepContinuousZoom(elapsedFrames) {
    const minimumMagnification = renderedGraphSettings.minMagnification();
    const maximumMagnification = renderedGraphSettings.maxMagnification();
    const { zoomScale: nextZoom, hasReachedBoundary } = nextContinuousZoomScale(
      {
        zoomScale: zoomFactor,
        zoomDirection: continuousZoomDirection,
        elapsedFrames,
        minimumMagnification,
        maximumMagnification,
      },
    );
    const centerX = renderedGraphSettings.width() / 2;
    const centerY = renderedGraphSettings.height() / 2;
    const worldCenter = getWorldPosFromScreen(
      centerX,
      centerY,
      graphTranslation,
      zoomFactor,
    );
    graph.setViewportTransform(nextZoom, [
      centerX - worldCenter.x * nextZoom,
      centerY - worldCenter.y * nextZoom,
    ]);
    return !hasReachedBoundary;
  }

  function advanceContinuousZoom(frameTimestamp) {
    continuousZoomFrame = undefined;
    if (continuousZoomDirection === 0) {
      return;
    }
    const elapsedMs = Math.min(
      MAXIMUM_FRAME_DURATION_MS,
      Math.max(0, frameTimestamp - continuousZoomPreviousFrameTime),
    );
    continuousZoomPreviousFrameTime = frameTimestamp;
    if (stepContinuousZoom(elapsedMs / NOMINAL_FRAME_DURATION_MS)) {
      continuousZoomFrame = requestAnimationFrame(advanceContinuousZoom);
    } else {
      continuousZoomDirection = 0;
      panCache?.refresh();
    }
  }

  graph.startContinuousZoom = function (zoomDirection) {
    if (continuousZoomDirection !== 0) {
      return false;
    }
    continuousZoomDirection = zoomDirection > 0 ? 1 : -1;
    continuousZoomPreviousFrameTime = performance.now();
    if (stepContinuousZoom(1)) {
      continuousZoomFrame = requestAnimationFrame(advanceContinuousZoom);
      return true;
    }
    continuousZoomDirection = 0;
    return false;
  };

  graph.stopContinuousZoom = function () {
    if (continuousZoomFrame !== undefined) {
      cancelAnimationFrame(continuousZoomFrame);
      continuousZoomFrame = undefined;
    }
    continuousZoomDirection = 0;
    continuousZoomPreviousFrameTime = undefined;
    panCache?.refresh();
  };

  // D3 owns transition completion, including interruption by another gesture.
  // Automatic framing also uses these commands without awaiting a result.
  function completeViewportTransition(transition, signal) {
    pendingViewportTransitionCount += 1;
    const interruptTransition = () => transition.selection().interrupt();
    signal?.addEventListener("abort", interruptTransition, { once: true });
    const completion = transition.end().then(
      () => true,
      () => false,
    );
    if (signal?.aborted) {
      interruptTransition();
    }
    return completion.finally(() => {
      pendingViewportTransitionCount -= 1;
      signal?.removeEventListener("abort", interruptTransition);
    });
  }

  graph.setSliderZoom = function (val, { signal } = {}) {
    const targetZoom = viewportTransform.normalizeZoom(
      val,
      renderedGraphSettings.minMagnification(),
      renderedGraphSettings.maxMagnification(),
    );
    if (targetZoom === undefined || !graphContainer) {
      return false;
    }
    const cx = 0.5 * renderedGraphSettings.width();
    const cy = 0.5 * renderedGraphSettings.height();
    const cp = getWorldPosFromScreen(cx, cy, graphTranslation, zoomFactor);
    const sP = [cp.x, cp.y, renderedGraphSettings.height() / zoomFactor];
    const eP = [cp.x, cp.y, renderedGraphSettings.height() / targetZoom];
    const pos_intp = d3.interpolateZoom(sP, eP);

    const transition = graphContainer
      .interrupt()
      .attr("transform", transform(sP, cx, cy))
      .transition()
      .duration(1)
      .attrTween("transform", function () {
        return function (t) {
          return transform(pos_intp(t), cx, cy);
        };
      })
      .on("end", function () {
        graphContainer.attr("transform", viewportTransformString());
        syncZoomState();
        reportViewportChanged();
      });
    return completeViewportTransition(transition, signal);
  };

  graph.setViewportTransform = function (scale, translation) {
    if (!updateViewportState(translation, scale)) {
      return false;
    }
    graphContainer?.interrupt().attr("transform", viewportTransformString());
    updateHaloRadius();
    return true;
  };

  graph.panViewport = function ({ xPx, yPx }) {
    if (!graphContainer || !updateViewportState([xPx, yPx], zoomFactor)) {
      return false;
    }
    graphContainer.interrupt().attr("transform", viewportTransformString());
    updateHaloRadius();
    return true;
  };

  graph.options = function () {
    return renderedGraphSettings;
  };

  // Renderer-owned presentation channel. The rendered graph runtime turns these
  // into RenderedGraphEvent values; the renderer never reaches a presentation
  // module directly.
  graph.setRenderedGraphEventPort = function (nextPort) {
    renderedGraphEventPort = { ...renderedGraphEventPort, ...nextPort };
  };

  function readLayoutStatus() {
    return {
      forceAlpha: force.alpha(),
      hasEnded:
        (classNodes?.length ?? 0) + (labelNodes?.length ?? 0) === 0 ||
        force.alpha() < force.alphaMin(),
      isPaused: paused,
    };
  }

  // Observation comes from the simulation drawing this mount. Node and label
  // occurrence identities are separate from the ontology entities they depict.
  graph.readLayoutState = function () {
    const layoutElementPositions = [
      ...(classNodes ?? []).map((node) => ({
        stableLayoutElementKey: `node:${node.id()}`,
        x: node.x,
        y: node.y,
      })),
      ...(labelNodes ?? []).map((label) => ({
        stableLayoutElementKey: `label:${label.property().id()}`,
        x: label.x,
        y: label.y,
      })),
    ];
    return {
      ...readLayoutStatus(),
      observedAtMs: performance.now(),
      widthPx: renderedGraphSettings.width(),
      heightPx: renderedGraphSettings.height(),
      layoutElementPositions,
    };
  };

  graph.readVisibleElementIds = function () {
    return {
      nodeIds: (classNodes ?? []).map((node) => String(node.id())),
      propertyIds: (properties ?? []).map((property) => String(property.id())),
    };
  };

  function arrangedElements() {
    return [
      ...(classNodes ?? []).map((node) => ({
        rendererKey: `node:${node.id()}`,
        element: node,
        position: node,
        kind: "node",
        canMove: true,
        canPin: true,
        rendererElementIds: [String(node.id())],
      })),
      ...(labelNodes ?? []).map((label) => {
        const property = label.property();
        // Mounted labels always belong to the accepted canonical drawing.
        const positionable =
          canonicalElements.bindings.get(property.id())?.positionable ===
            true && !isSolitaryLabel(label);
        return {
          rendererKey: `label:${property.id()}`,
          element: property,
          position: label,
          kind: "property-label",
          canMove: positionable,
          canPin:
            positionable &&
            (label.link().isLoop()
              ? label.link().domain().links().length > 1
              : label.link().layers().length > 1),
          rendererElementIds: [
            String(property.id()),
            ...(property.inverse() ? [String(property.inverse().id())] : []),
          ],
        };
      }),
    ];
  }

  graph.readArrangement = function () {
    return arrangedElements().map(({ element, position, ...description }) => ({
      ...description,
      xPx: position.x,
      yPx: position.y,
      isPinned: element.pinned() === true,
    }));
  };

  // One drawn node or label in graph units, from the model alone: no SVG
  // measurement, traversal or whole-scene DTO.
  function readLiveOccurrenceFootprint(rendererId) {
    const id = String(rendererId);
    const node = liveNodesById.get(id);
    const label = liveLabelsById.get(id);
    const element = node ?? label?.element;
    const position = node ?? label?.position;
    if (!element || !position || !liveCanonicalPrimitives.has(element)) {
      return null;
    }
    const rectangular =
      !node ||
      element.renderType?.() === "rect" ||
      element.getRectangularRepresentation?.();
    const diameter = 2 * (element.actualRadius?.() ?? 0);
    return {
      element,
      position,
      offsetY: label?.offsetY ?? 0,
      width: rectangular ? (element.width?.() ?? diameter) : diameter,
      height: rectangular ? (element.height?.() ?? diameter) : diameter,
      shape: rectangular ? "rectangle" : "ellipse",
      drawnGroup: node ? element.nodeElement() : element.labelElement(),
    };
  }

  graph.readOccurrenceGeometry = function (rendererId) {
    const footprint = readLiveOccurrenceFootprint(rendererId);
    if (!footprint) {
      return null;
    }
    const { position, offsetY, width, height, shape } = footprint;
    return {
      xPx: position.x * zoomFactor + graphTranslation[0],
      yPx: (position.y + offsetY) * zoomFactor + graphTranslation[1],
      widthPx: width * zoomFactor,
      heightPx: height * zoomFactor,
      shape,
    };
  };

  // Selection is the expansion's only trigger, so a tap, a search result and a
  // controller command all grow the same occurrence. The editor keeps its own
  // tools around a selected element and never expands one.
  function expandSelectedOccurrence(selectedElementIds) {
    if (!selectedOccurrenceExpansion) {
      return;
    }
    const footprint =
      selectedElementIds.length === 1 && !editMode
        ? readLiveOccurrenceFootprint(selectedElementIds[0])
        : null;
    if (!footprint?.drawnGroup?.node()) {
      selectedOccurrenceExpansion.collapse();
      return;
    }
    const { element, position, offsetY, drawnGroup } = footprint;
    const rendererId = selectedElementIds[0];
    const nameText = element.labelForCurrentLanguage?.() || "";
    selectedOccurrenceExpansion.expand({
      shape: footprint.shape,
      widthPx: footprint.width,
      heightPx: footprint.height,
      // Read at every move; an occurrence a redraw retired has no position.
      readCenter: () =>
        liveCanonicalPrimitives.has(element)
          ? { x: position.x, y: position.y + offsetY }
          : null,
      name: {
        text: nameText,
        // Read when an animation starts or ends on the label; a redraw may
        // have replaced the group since, so it is looked up again each time.
        readDrawn: () =>
          nameText
            ? readDrawnNameLine(
                readLiveOccurrenceFootprint(rendererId)?.drawnGroup,
              )
            : null,
      },
      restingAppearance: readRestingAppearance(
        drawnGroup
          .select(footprint.shape === "ellipse" ? "circle" : "rect")
          .node(),
        drawnGroup.select("text").node(),
      ),
    });
  }

  // A named occurrence draws its name as the first line of its text block.
  // Only the browser's layout knows where that line ended up, so its centre is
  // reported in client pixels; the font size stays in graph units.
  function readDrawnNameLine(drawnGroup) {
    const nameLine = drawnGroup?.select("text").node()?.querySelector("tspan");
    const view = nameLine?.ownerDocument?.defaultView;
    if (!view || typeof nameLine.getBoundingClientRect !== "function") {
      return null;
    }
    const box = nameLine.getBoundingClientRect();
    const fontSize = Number.parseFloat(
      view.getComputedStyle(nameLine).fontSize,
    );
    return box.width > 0 && box.height > 0 && fontSize > 0
      ? {
          clientXPx: box.left + box.width / 2,
          clientYPx: box.top + box.height / 2,
          fontSize,
        }
      : null;
  }

  // Hover and selection repaint a shape. The expansion grows out of the node
  // as it is drawn at rest, so those states are lifted for one style read and
  // put back before anything is painted.
  const TRANSIENT_SHAPE_STATE_CLASSES = Object.freeze([
    "hovered",
    "focused",
    "hoveredForEditing",
  ]);
  function readRestingAppearance(shapeElement, textElement) {
    const view = shapeElement?.ownerDocument?.defaultView;
    if (!view) {
      return { isDashed: false };
    }
    const liftedStateClasses = TRANSIENT_SHAPE_STATE_CLASSES.filter(
      (stateClass) => shapeElement.classList.contains(stateClass),
    );
    shapeElement.classList.remove(...liftedStateClasses);
    try {
      const shapeStyle = view.getComputedStyle(shapeElement);
      const dash = shapeStyle.strokeDasharray;
      const textStyle = textElement
        ? view.getComputedStyle(textElement)
        : undefined;
      return {
        fill: shapeStyle.fill,
        stroke: shapeStyle.stroke,
        strokeWidth: shapeStyle.strokeWidth,
        isDashed: Boolean(dash) && dash !== "none",
        // The node's own label already carries the ink chosen for this fill,
        // and the face the grown name has to keep to stay the same name.
        ink: textStyle?.fill,
        fontFamily: textStyle?.fontFamily,
        fontWeight: textStyle?.fontWeight,
      };
    } finally {
      shapeElement.classList.add(...liftedStateClasses);
    }
  }

  graph.applyArrangement = function (changes) {
    const elements = new Map();
    for (const entry of arrangedElements()) {
      elements.set(entry.rendererKey, entry);
    }
    const resolved = changes.map((change) => {
      const occurrence = elements.get(change.rendererKey);
      if (
        !occurrence ||
        (change.xPx !== undefined && !occurrence.canMove) ||
        (change.isPinned === true && !occurrence.canPin)
      ) {
        throw new RangeError(
          "The drawn occurrence cannot accept this arrangement change.",
        );
      }
      return { change, ...occurrence };
    });
    for (const { change, element, position } of resolved) {
      if (change.xPx !== undefined) {
        position.x = change.xPx;
        position.y = change.yPx;
        position.px = position.x;
        position.py = position.y;
        position.vx = 0;
        position.vy = 0;
      }
      if (
        change.isPinned !== undefined &&
        change.isPinned !== element.pinned()
      ) {
        if (change.isPinned) {
          element.drawPin();
          pickAndPin.addPinnedElement(element);
        } else {
          element.removePin();
        }
      }
      if (element.pinned() || paused) {
        position.fx = position.x;
        position.fy = position.y;
      } else {
        position.fx = null;
        position.fy = null;
      }
    }
    recalculatePositions();
    if (paused) {
      force.stop();
    } else {
      force.start();
    }
  };

  graph.selectOccurrence = function (rendererKey, { editLabel = false } = {}) {
    const occurrence =
      rendererKey === null
        ? null
        : arrangedElements().find((entry) => entry.rendererKey === rendererKey);
    if (rendererKey !== null && !occurrence) {
      throw new RangeError("The selected occurrence is no longer drawn.");
    }
    focuser.reset();
    if (occurrence) {
      focuser.handle(undefined, occurrence.element, true);
      if (editLabel && editMode) {
        occurrence.element.enableEditing(true);
      }
    } else {
      graph.reportRenderedElementSelection([]);
      graph.removeEditElements();
    }
  };

  graph.isReadyForPaint = function () {
    return Boolean(
      graphContainer &&
      !graphContainer.classed("is-render-pending") &&
      pendingViewportTransitionCount === 0,
    );
  };

  graph.retireRenderGeneration = function () {
    panCache?.dispose();
    panCache = undefined;
    selectedOccurrenceExpansion?.collapse();
    hasActiveRenderInteractions = false;
    renderInteractionEpoch++;
    activeDragIdentifiers.clear();
    dragIntents.clear();
    releaseOwnedMouseGesture(activeMouseDrag);
    releaseOwnedMouseGesture(activeMousePan);
    activeMouseDrag = undefined;
    activeMousePan = undefined;
    force.on("tick.runtimeLayout", null).on("end.runtimeLayout", null).stop();
    invalidProjectedLabels = undefined;
    graph.stopContinuousZoom();
    const svgRoot = graphContainer?.node()?.parentNode;
    if (svgRoot) {
      d3.select(svgRoot).interrupt().on(".zoom", null);
      d3.select(svgRoot).selectAll("*").on(".drag", null);
    }
    graphContainer?.interrupt();
    graphContainer?.selectAll("*").interrupt();
    clearTimeout(delayedHider);
    clearAllHover();
    retireEditorOwnership();
  };

  graph.clearRenderedGraph = function () {
    canonicalElements = undefined;
    acceptedDrawing = undefined;
    drawingPresentation = undefined;
    liveCanonicalPrimitives.clear();
    liveNodesById.clear();
    liveLabelsById.clear();
    focuser.retainOnly(liveCanonicalPrimitives);
    unfilteredData = { nodes: [], properties: [] };
    classNodes = [];
    labelNodes = [];
    invalidProjectedLabels = undefined;
    properties = [];
    links = [];
    force.nodes([]);
    force.links([]);
    graphContainer?.selectAll("*").remove();
    graphContainer?.classed("is-render-pending", false);
    nodeElements =
      labelGroupElements =
      cardinalityElements =
      linkGroups =
      linkPathElements =
        undefined;
    renderedGraphSettings.colorExternalsModule().filter([], []);
  };

  graph.dispose = function () {
    graph.retireRenderGeneration();
    graph.clearRenderedGraph();
  };

  graph.isRenderedOccurrenceCurrent = (element) =>
    hasActiveRenderInteractions && liveCanonicalPrimitives.has(element);

  // Renderer-owned warning channel. Element modules raise a bounded code and
  // message here instead of reaching into a presentation module; the rendered
  // graph runtime turns this into a render-warning-raised event.
  graph.raiseRenderWarning = function (warningCode, message) {
    renderedGraphEventPort.publishRenderWarning(warningCode, message);
  };

  // Renderer-owned selection channel. An element reports which drawn nodes are
  // selected using the renderer's own ids; the runtime turns those into
  // ontology element references for the controller.
  graph.reportRenderedElementSelection = function (selectedElementIds) {
    const selectedIds = Array.isArray(selectedElementIds)
      ? selectedElementIds
      : [];
    renderedGraphEventPort.publishRenderedElementSelection(selectedIds);
    expandSelectedOccurrence(selectedIds);
  };
  graph.currentRenderInteractionEpoch = function () {
    return renderInteractionEpoch;
  };
  graph.requestRecordLabelEdit = function (
    recordId,
    text,
    deriveIriFromLabel,
    interactionEpoch,
  ) {
    if (
      !hasActiveRenderInteractions ||
      interactionEpoch !== renderInteractionEpoch
    ) {
      return false;
    }
    return renderedGraphEventPort.publishRecordLabelEdit(
      String(recordId),
      text,
      deriveIriFromLabel,
    );
  };
  // search functionality

  graph.language = function (newLanguage) {
    if (!arguments.length) {
      return language;
    }

    // Just update if the language changes
    if (language !== newLanguage) {
      language = newLanguage || "default";
      redrawContent();
      recalculatePositions();

      graph.resetSearchHighlight();
    }
    return graph;
  };

  /** --------------------------------------------------------- **/
  /** graph / rendering  related functions                      **/
  /** --------------------------------------------------------- **/

  let lastExecutedElement = null;
  let lastExecutedTime = 0;
  function executeModules(selectedElement, event, forced) {
    const now = performance.now();
    if (
      lastExecutedElement === selectedElement &&
      now - lastExecutedTime < 300
    ) {
      return;
    }
    lastExecutedElement = selectedElement;
    lastExecutedTime = now;

    focuser.handle(event, selectedElement, forced);
    pickAndPin.handle(event, selectedElement, forced);
  }

  function isSolitaryLabel(d) {
    if (!d) {
      return false;
    }
    // Canonical placements preserve identities; link topology still determines
    // midpoint constraints and interaction authority, as in WebVOWL 1.1.7.
    let link;
    if (elementTools.isLabel(d) || elementTools.isProperty(d)) {
      link = d.link();
    }
    if (
      link &&
      typeof link.layers === "function" &&
      link.layers() &&
      link.layers().length === 1 &&
      !link.loops()
    ) {
      return true;
    }
    return false;
  }

  function captureMouseGesture(event, namespace) {
    if (event.sourceEvent?.type !== "mousedown") {
      return undefined;
    }
    const view = event.sourceEvent.view;
    const selection = d3.select(view);
    return {
      view,
      namespace,
      move: selection.on(`mousemove.${namespace}`),
      end: selection.on(`mouseup.${namespace}`),
    };
  }

  function releaseOwnedMouseGesture(gesture) {
    if (!gesture) {
      return;
    }
    const { view, namespace, move, end } = gesture;
    const selection = d3.select(view);
    // A different widget may have begun a gesture on this window since ours.
    if (
      selection.on(`mousemove.${namespace}`) === move &&
      selection.on(`mouseup.${namespace}`) === end
    ) {
      selection.on(`mousemove.${namespace} mouseup.${namespace}`, null);
      d3.dragEnable(view);
    }
  }

  function createInteractionBehaviours(viewportZoom = d3.zoom()) {
    activeDragIdentifiers.clear();
    dragIntents.clear();
    const interactionEpoch = renderInteractionEpoch;
    const isCurrentInteraction = (element) =>
      hasActiveRenderInteractions &&
      interactionEpoch === renderInteractionEpoch &&
      Boolean(
        graphContainer &&
        (element === graphContainer.node()?.parentNode ||
          graphContainer.node()?.contains(element)),
      );

    dragBehaviour = d3
      .drag()
      .clickDistance(DRAG_ACTIVATION_DISTANCE_PX)
      .filter(function (event, datum) {
        const element = datum?.property ? datum.property() : datum;
        const positionable =
          !canonicalElements ||
          canonicalElements.bindings.get(element?.id?.())?.positionable ===
            true;
        return (
          isCurrentInteraction(this) &&
          positionable &&
          !event.ctrlKey &&
          !event.button
        );
      })
      .subject(function (_event, d) {
        return d;
      })
      .on("start", function (event, d) {
        if (!isCurrentInteraction(this)) {
          return;
        }
        activeMouseDrag = captureMouseGesture(event, "drag") ?? activeMouseDrag;
        // D3 owns the gesture so dragging a constrained label cannot pan the
        // canvas. Its callbacks leave the label and simulation unchanged.
        if (isSolitaryLabel(d)) {
          return;
        }
        const pointer = dragClientPoint(event);
        if (pointer) {
          dragIntents.set(event.identifier, { pointer, moved: false });
        }
      })
      .on("drag", function (event, d) {
        if (!isCurrentInteraction(this) || isSolitaryLabel(d)) {
          return;
        }
        const intent = dragIntents.get(event.identifier);
        if (!intent) {
          return;
        }
        if (!intent.moved) {
          const pointer = dragClientPoint(event);
          if (
            !pointer ||
            Math.hypot(
              pointer.x - intent.pointer.x,
              pointer.y - intent.pointer.y,
            ) <= DRAG_ACTIVATION_DISTANCE_PX
          ) {
            return;
          }
          intent.moved = true;
          activateDrag(event, d);
        }
        moveDrag(event, d);
      })
      .on("end", function (event, d) {
        if (!isCurrentInteraction(this)) {
          return;
        }
        const intent = dragIntents.get(event.identifier);
        dragIntents.delete(event.identifier);
        activeDragIdentifiers.delete(event.identifier);
        panCache?.refresh();
        if (event.sourceEvent?.type === "mouseup") {
          activeMouseDrag = undefined;
        }
        if (!intent?.moved) {
          if (intent && event.sourceEvent?.type !== "touchcancel" && d.id) {
            executeModules(d, event, true);
          }
          return;
        }
        finishDrag(event, d);
      });

    function dragClientPoint(event) {
      const source = event.sourceEvent;
      const pointer = source?.changedTouches
        ? Array.from(source.changedTouches).find(
            (touch) => touch.identifier === event.identifier,
          )
        : source;
      return Number.isFinite(pointer?.clientX) &&
        Number.isFinite(pointer?.clientY)
        ? { x: pointer.clientX, y: pointer.clientY }
        : undefined;
    }

    function activateDrag(event, d) {
      activeDragIdentifiers.add(event.identifier);
      panCache?.invalidate();
      clearAllHover();
      event.sourceEvent.stopPropagation(); // Prevent panning
      graph.ignoreOtherHoverEvents(true);
      if (d.type && d.type() === "Class_dragger") {
        classDragger.mouseButtonPressed = true;
        clearTimeout(delayedHider);
        classDragger.selectedViaTouch(true);
        d.parentNode().locked(true);
        draggingStarted = true;
      } else if (d.type && d.type() === "Range_dragger") {
        graph.ignoreOtherHoverEvents(true);
        clearTimeout(delayedHider);
        frozenDomainForPropertyDragger = shadowClone.parentNode().domain();
        frozenRangeForPropertyDragger = shadowClone.parentNode().range();
        shadowClone.setInitialPosition();
        shadowClone.hideClone(false);
        shadowClone.hideParentProperty(true);
        shadowClone.updateElement();
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);
        frozenDomainForPropertyDragger.frozen(true);
        frozenDomainForPropertyDragger.locked(true);
        frozenRangeForPropertyDragger.frozen(true);
        frozenRangeForPropertyDragger.locked(true);
        domainDragger.updateElement();
        domainDragger.mouseButtonPressed = true;
        rangeDragger.updateElement();
        rangeDragger.mouseButtonPressed = true;
        //  shadowClone.setPosition(d.x, d.y);
      } else if (d.type && d.type() === "Domain_dragger") {
        graph.ignoreOtherHoverEvents(true);
        clearTimeout(delayedHider);
        frozenDomainForPropertyDragger = shadowClone.parentNode().domain();
        frozenRangeForPropertyDragger = shadowClone.parentNode().range();
        shadowClone.setInitialPosition();
        shadowClone.hideClone(false);
        shadowClone.hideParentProperty(true);
        shadowClone.updateElement();
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);

        frozenDomainForPropertyDragger.frozen(true);
        frozenDomainForPropertyDragger.locked(true);
        frozenRangeForPropertyDragger.frozen(true);
        frozenRangeForPropertyDragger.locked(true);
        domainDragger.updateElement();
        domainDragger.mouseButtonPressed = true;
        rangeDragger.updateElement();
        rangeDragger.mouseButtonPressed = true;
      } else {
        d.locked(true);
      }
    }

    function moveDrag(event, d) {
      if (d.type && d.type() === "Class_dragger") {
        clearTimeout(delayedHider);
        classDragger.setPosition(event.x, event.y);
      } else if (d.type && d.type() === "Range_dragger") {
        clearTimeout(delayedHider);
        rangeDragger.setPosition(event.x, event.y);
        shadowClone.setPosition(event.x, event.y);
        domainDragger.updateElementViaRangeDragger(event.x, event.y);
      } else if (d.type && d.type() === "Domain_dragger") {
        clearTimeout(delayedHider);
        domainDragger.setPosition(event.x, event.y);
        shadowClone.setPositionDomain(event.x, event.y);
        rangeDragger.updateElementViaDomainDragger(event.x, event.y);
      } else {
        d.px = event.x;
        d.py = event.y;
        d.x = event.x;
        d.y = event.y;
        d.fx = event.x;
        d.fy = event.y;
        if (graph.paused() === false) {
          force.resume();
        } else {
          recalculatePositions();
        }
        updateHaloRadius();
        if (d.renderType && d.renderType() === "round") {
          classDragger.setParentNode(d);
          setDeleteHoverElementPosition(d);
          setAddDataPropertyHoverElementPosition(d);
        }
      }
    }

    function finishDrag(event, d) {
      graph.ignoreOtherHoverEvents(false);
      clearAllHover();
      if (d.type && d.type() === "Class_dragger") {
        const nX = classDragger.x;
        const nY = classDragger.y;
        clearTimeout(delayedHider);
        classDragger.mouseButtonPressed = false;
        classDragger.selectedViaTouch(false);
        d.setParentNode(d.parentNode());

        const draggerEndPos = [nX, nY];
        const targetNode = graph.getTargetNode(draggerEndPos);
        if (targetNode) {
          createNewObjectProperty(d.parentNode(), targetNode, draggerEndPos);
        }
        if (touchDevice === false) {
          editElementHoverOut();
        }
        draggingStarted = false;
      } else if (d.type && d.type() === "Range_dragger") {
        graph.ignoreOtherHoverEvents(false);
        frozenDomainForPropertyDragger.frozen(false);
        frozenDomainForPropertyDragger.locked(false);
        frozenRangeForPropertyDragger.frozen(false);
        frozenRangeForPropertyDragger.locked(false);
        rangeDragger.mouseButtonPressed = false;
        domainDragger.mouseButtonPressed = false;
        domainDragger.updateElement();
        rangeDragger.updateElement();
        shadowClone.hideClone(true);
        const rX = rangeDragger.x;
        const rY = rangeDragger.y;
        const rangeDraggerEndPos = [rX, rY];
        let targetRangeNode = graph.getTargetNode(rangeDraggerEndPos);
        if (elementTools.isDatatype(targetRangeNode) === true) {
          targetRangeNode = null;
          console.warn(
            "---------------TARGET NODE IS A DATATYPE/ LITERAL ------------",
          );
        }

        if (targetRangeNode === null) {
          d.reDrawEverthing();
          shadowClone.hideParentProperty(false);
        } else {
          d.updateRange(targetRangeNode);
          graph.update();
          shadowClone.hideParentProperty(false);
        }
      } else if (d.type && d.type() === "Domain_dragger") {
        graph.ignoreOtherHoverEvents(false);
        frozenDomainForPropertyDragger.frozen(false);
        frozenDomainForPropertyDragger.locked(false);
        frozenRangeForPropertyDragger.frozen(false);
        frozenRangeForPropertyDragger.locked(false);
        rangeDragger.mouseButtonPressed = false;
        domainDragger.mouseButtonPressed = false;
        domainDragger.updateElement();
        rangeDragger.updateElement();
        shadowClone.hideClone(true);

        const dX = domainDragger.x;
        const dY = domainDragger.y;
        const domainDraggerEndPos = [dX, dY];
        let targetDomainNode = graph.getTargetNode(domainDraggerEndPos);
        if (elementTools.isDatatype(targetDomainNode) === true) {
          targetDomainNode = null;
          console.warn(
            "---------------TARGET NODE IS A DATATYPE/ LITERAL ------------",
          );
        }
        shadowClone.hideClone(true);
        if (targetDomainNode === null) {
          d.reDrawEverthing();
          shadowClone.hideParentProperty(false);
        } else {
          d.updateDomain(targetDomainNode);
          graph.update();
          shadowClone.hideParentProperty(false);
        }
      } else {
        d.locked(false);
        const pnp = renderedGraphSettings.pickAndPinModule();
        if (pnp.enabled() === true) {
          if (d.id) {
            // node
            pnp.handle(event, d, true);
          }
          if (d.property) {
            pnp.handle(event, d.property(), true);
          }
        } else {
          d.fx = null;
          d.fy = null;
          if (d.property) {
            d.property().fx = null;
            d.property().fy = null;
            if (d.property().inverse()) {
              d.property().inverse().fx = null;
              d.property().inverse().fy = null;
            }
          }
        }
      }
    }

    // Apply the zooming factor.
    zoom = viewportZoom
      .filter(function (event) {
        return (
          isCurrentInteraction(this) &&
          (!event.ctrlKey || event.type === "wheel") &&
          !event.button
        );
      })
      .scaleExtent([
        renderedGraphSettings.minMagnification(),
        renderedGraphSettings.maxMagnification(),
      ])
      .on("start", function (event) {
        if (!isCurrentInteraction(this)) {
          return;
        }
        activeMousePan = captureMouseGesture(event, "zoom") ?? activeMousePan;
        clearAllHover();
        if (event.sourceEvent) {
          panCache?.beginPan();
        }
      })
      .on("zoom", function (event) {
        if (isCurrentInteraction(this)) {
          zoomed(event);
        }
      })
      .on("end", function (event) {
        if (isCurrentInteraction(this)) {
          panCache?.endPan();
        }
        if (
          isCurrentInteraction(this) &&
          event.sourceEvent?.type === "mouseup"
        ) {
          activeMousePan = undefined;
        }
      });
  }

  // Initializes the graph and its first set of native interaction behaviours.
  function initializeGraph() {
    renderedGraphSettings.graphContainerElement(graphContainerElement);
    force = createLegacyForceSimulation({
      maxStepsPerFrame: 2,
      frameBudgetMs: 32,
      // Leave time for drawing and the next pointer event during a drag.
      shouldBatchSteps: () => activeDragIdentifiers.size === 0,
    })
      .on("step", projectLayoutStep)
      .on("tick", hiddenRecalculatePositions);
    createInteractionBehaviours();
    draggerObjectsArray.push(classDragger);
    draggerObjectsArray.push(rangeDragger);
    draggerObjectsArray.push(domainDragger);
    draggerObjectsArray.push(shadowClone);
    force.stop();
  }

  graph.lazyRefresh = function () {
    redrawContent();
    recalculatePositions();
  };

  function hiddenRecalculatePositions() {
    finishedLoadingSequence = false;
    if (renderedGraphEventPort.isOntologyRenderable() === false) {
      force.stop();
      graph.updateProgressBarMode();
      renderedGraphEventPort.publishRenderWarning(
        "RENDER_POSITIONS_UNAVAILABLE",
        "The rendered graph could not recalculate element positions.",
      );
      return;
    }
    if (updateRenderingDuringSimulation === false) {
      const progress = Math.max(0, Math.min(1, 1.0 - 10 * force.alpha()));
      const percentValue = Math.min(100, Math.max(0, parseInt(200 * progress)));
      renderedGraphEventPort.publishRenderProgress(percentValue);

      if (progress >= 0.5) {
        updateRenderingDuringSimulation = true;
        // show graph container;
        if (graphContainer) {
          graphContainer.classed("is-render-pending", false);
          renderedGraphEventPort.publishRenderProgress(100);
        }

        if (initialLoad) {
          if (graph.paused() === false) {
            force.resume();
          } // resume force
          initialLoad = false;
        }

        finishedLoadingSequence = true;
        if (showFPS === true) {
          force.on("tick", recalculatePositionsWithFPS);
          recalculatePositionsWithFPS();
        } else {
          force.on("tick", recalculatePositions);
          recalculatePositions();
        }

        if (centerGraphViewOnLoad === true && force.nodes().length > 0) {
          if (force.nodes().length < 10) {
            graph.zoomAndCenterGraph(true);
          } // uses dynamic zoomer;
          else {
            graph.zoomAndCenterGraph();
          }
          centerGraphViewOnLoad = false;
          // console.log("--------------------------------------")
        }

        graph.showEditorHintIfNeeded();

        if (renderedGraphEventPort.hasMissingImports()) {
          renderedGraphEventPort.publishRenderWarning(
            "MISSING_IMPORTS",
            "The ontology was rendered with unresolved imports.",
          );
        }
        renderedGraphEventPort.publishRenderProgress(100);
      }
    }
  }

  graph.showEditorHintIfNeeded = function () {
    if (seenEditorHint === false && editMode === true) {
      seenEditorHint = true;
      renderedGraphEventPort.publishRenderWarning(
        "EDITOR_MODE_HINT",
        "Editor mode is active.",
      );
    }
  };

  graph.setRenderingDiagnosticsEnabled = function (enabled) {
    showFPS = enabled;
    then = Date.now();
    if (force && finishedLoadingSequence === true) {
      force.on(
        "tick",
        enabled ? recalculatePositionsWithFPS : recalculatePositions,
      );
    }
  };
  function recalculatePositionsWithFPS(event) {
    // compute the fps

    recalculatePositions(event);
    now = Date.now();
    const diff = now - then;
    const fps = diff > 0 ? Number((1000 / diff).toFixed(2)) : 0;
    renderedGraphEventPort.publishRenderingStatistics({
      framesPerSecond: fps,
      nodeCount: force.nodes().length,
      linkCount: force.links().length,
    });
    then = Date.now();
  }

  /** Center constrained labels before the next solver step, without SVG writes. */
  function recenterSolitaryLabel(label) {
    const link = label.link();
    const projected = projectLegacyLabelPosition(link.domain(), link.range());
    if (!projected) {
      return false;
    }
    const { position, domainIntersection, rangeIntersection } = projected;
    label.x = position.x;
    label.y = position.y;
    if (editMode) {
      label.linkDomainIntersection = domainIntersection;
      label.linkRangeIntersection = rangeIntersection;
    }
    return true;
  }

  function projectLayoutStep() {
    invalidProjectedLabels = undefined;
    if (!updateRenderingDuringSimulation) {
      return;
    }
    // Preserve the renderer's exact projection set: invisible set-operator
    // labels participate in the solver but have never been recentered here.
    labelGroupElements.each((label) => {
      if (isSolitaryLabel(label) && !recenterSolitaryLabel(label)) {
        (invalidProjectedLabels ??= new Set()).add(label);
      }
    });
  }

  function recalculatePositions(event) {
    panCache?.invalidate();
    let skippedUpdates = 0;
    // A force tick follows its numerical projection synchronously. Direct
    // arrangement/drag/redraw calls still need to project their changed points.
    const wasProjected = event?.type === "tick";
    const validLabelPosition = (label) =>
      wasProjected
        ? !invalidProjectedLabels?.has(label)
        : recenterSolitaryLabel(label);

    // Set node positions

    // add switch for edit mode to make this faster;
    if (!editMode) {
      nodeElements.each(function (node) {
        if (!svgRenderingGuard.setTransform(this, node)) {
          skippedUpdates++;
        }
      });

      // Set label group positions
      labelGroupElements.each(function (label) {
        // force centered positions on single-layered links
        if (isSolitaryLabel(label) && !validLabelPosition(label)) {
          skippedUpdates++;
          return;
        }
        if (!svgRenderingGuard.setTransform(this, label)) {
          skippedUpdates++;
        }
      });
      // Set link paths and calculate additional information
      linkPathElements.each(function (l) {
        const curvePoint = l.label();
        if (l.isLoop()) {
          if (
            !svgRenderingGuard.isFinitePoint(l.domain()) ||
            !svgRenderingGuard.isFinitePoint(curvePoint)
          ) {
            skippedUpdates++;
            return;
          }
          const loopPoints = math.getLoopPoints(l);
          if (
            !svgRenderingGuard.setCurvePath(
              this,
              [loopPoints[0], curvePoint, loopPoints[1]],
              -1,
            )
          ) {
            skippedUpdates++;
          }
          return;
        }
        if (
          !svgRenderingGuard.isFinitePoint(curvePoint) ||
          !svgRenderingGuard.isFinitePoint(l.domain()) ||
          !svgRenderingGuard.isFinitePoint(l.range())
        ) {
          skippedUpdates++;
          return;
        }
        const straight = isSolitaryLabel(curvePoint);
        const pathStart = math.calculateIntersection(
          straight ? l.range() : curvePoint,
          l.domain(),
          1,
        );
        const pathEnd = math.calculateIntersection(
          straight ? l.domain() : curvePoint,
          l.range(),
          1,
        );

        if (
          !(straight
            ? svgRenderingGuard.setLinePath(this, pathStart, pathEnd)
            : svgRenderingGuard.setCurvePath(this, [
                pathStart,
                curvePoint,
                pathEnd,
              ]))
        ) {
          skippedUpdates++;
        }
      });

      // Set cardinality positions
      cardinalityElements.each(function (property) {
        const label = property.link().label(),
          range = property.range();
        if (
          !svgRenderingGuard.isFinitePoint(label) ||
          !svgRenderingGuard.isFinitePoint(range)
        ) {
          skippedUpdates++;
          return;
        }
        const pos = math.calculateIntersection(
            label,
            range,
            CARDINALITY_HDISTANCE,
          ),
          normalV = math.calculateNormalVector(
            label,
            range,
            CARDINALITY_VDISTANCE,
          );

        if (!svgRenderingGuard.setTransform(this, pos, normalV)) {
          skippedUpdates++;
        }
      });

      reportInvalidGeometry(skippedUpdates);
      updateHaloRadius();
      // Positions were just written, so the expansion moves in this same
      // frame. The editor branch below never shows one.
      selectedOccurrenceExpansion?.follow();
      return;
    }

    // TODO: this is Editor redraw function // we need to make this faster!!

    nodeElements.each(function (node) {
      if (!svgRenderingGuard.setTransform(this, node)) {
        skippedUpdates++;
      }
    });

    // Set label group positions
    labelGroupElements.each(function (label) {
      // force centered positions on single-layered links
      const link = label.link();
      if (isSolitaryLabel(label)) {
        if (!validLabelPosition(label)) {
          skippedUpdates++;
          return;
        }
      } else {
        if (
          !svgRenderingGuard.isFinitePoint(label) ||
          !svgRenderingGuard.isFinitePoint(link.domain()) ||
          !svgRenderingGuard.isFinitePoint(link.range())
        ) {
          skippedUpdates++;
          return;
        }
        const linkDomainIntersection = math.calculateIntersection(
          link.label(),
          link.domain(),
          0,
        );
        const linkRangeIntersection = math.calculateIntersection(
          link.label(),
          link.range(),
          0,
        );
        if (
          !svgRenderingGuard.isFinitePoint(linkDomainIntersection) ||
          !svgRenderingGuard.isFinitePoint(linkRangeIntersection)
        ) {
          skippedUpdates++;
          return;
        }
        label.linkDomainIntersection = linkDomainIntersection;
        label.linkRangeIntersection = linkRangeIntersection;
      }
      if (
        link.property().focused() === true ||
        link.property() === hoveredPropertyElement
      ) {
        rangeDragger.updateElement();
        domainDragger.updateElement();
        // shadowClone.setPosition(link.property().range().x,link.property().range().y);
        // shadowClone.setPositionDomain(link.property().domain().x,link.property().domain().y);
      }
      if (!svgRenderingGuard.setTransform(this, label)) {
        skippedUpdates++;
      }
    });
    // Set link paths and calculate additional information
    linkPathElements.each(function (l) {
      const curvePoint = l.label();
      if (l.isLoop()) {
        if (
          !svgRenderingGuard.isFinitePoint(l.domain()) ||
          !svgRenderingGuard.isFinitePoint(curvePoint)
        ) {
          skippedUpdates++;
          return;
        }
        const ptrAr = math.getLoopPoints(l);
        if (
          !svgRenderingGuard.setCurvePath(
            this,
            [ptrAr[0], curvePoint, ptrAr[1]],
            -1,
          )
        ) {
          skippedUpdates++;
          return;
        }
        l.label().linkRangeIntersection = ptrAr[1];
        l.label().linkDomainIntersection = ptrAr[0];

        if (
          l.property().focused() === true ||
          l.property() === hoveredPropertyElement
        ) {
          rangeDragger.updateElement();
          domainDragger.updateElement();
        }
        return;
      }
      if (
        !svgRenderingGuard.isFinitePoint(curvePoint) ||
        !svgRenderingGuard.isFinitePoint(l.domain()) ||
        !svgRenderingGuard.isFinitePoint(l.range())
      ) {
        skippedUpdates++;
        return;
      }
      const straight = isSolitaryLabel(curvePoint);
      const pathStart = math.calculateIntersection(
        straight ? l.range() : curvePoint,
        l.domain(),
        1,
      );
      const pathEnd = math.calculateIntersection(
        straight ? l.domain() : curvePoint,
        l.range(),
        1,
      );
      if (
        !(straight
          ? svgRenderingGuard.setLinePath(this, pathStart, pathEnd)
          : svgRenderingGuard.setCurvePath(this, [
              pathStart,
              curvePoint,
              pathEnd,
            ]))
      ) {
        skippedUpdates++;
        return;
      }
      l.linkRangeIntersection = pathStart;
      l.linkDomainIntersection = pathEnd;
      if (
        l.property().focused() === true ||
        l.property() === hoveredPropertyElement
      ) {
        domainDragger.updateElement();
        rangeDragger.updateElement();
        // shadowClone.setPosition(l.property().range().x,l.property().range().y);
        // shadowClone.setPositionDomain(l.property().domain().x,l.property().domain().y);
      }
    });

    // Set cardinality positions
    cardinalityElements.each(function (property) {
      const label = property.link().label(),
        range = property.range();
      if (
        !svgRenderingGuard.isFinitePoint(label) ||
        !svgRenderingGuard.isFinitePoint(range)
      ) {
        skippedUpdates++;
        return;
      }
      const pos = math.calculateIntersection(
          label,
          range,
          CARDINALITY_HDISTANCE,
        ),
        normalV = math.calculateNormalVector(
          label,
          range,
          CARDINALITY_VDISTANCE,
        );

      if (!svgRenderingGuard.setTransform(this, pos, normalV)) {
        skippedUpdates++;
      }
    });

    if (hoveredNodeElement) {
      setDeleteHoverElementPosition(hoveredNodeElement);
      setAddDataPropertyHoverElementPosition(hoveredNodeElement);
      if (draggingStarted === false) {
        classDragger.setParentNode(hoveredNodeElement);
      }
    }
    if (hoveredPropertyElement) {
      setDeleteHoverElementPositionProperty(hoveredPropertyElement);
    }

    reportInvalidGeometry(skippedUpdates);
    updateHaloRadius();
    if (graphContainer?.node()?.ownerDocument?.visibilityState !== "hidden") {
      renderedGraphEventPort.publishSelectedOccurrenceGeometry?.();
    }
  }

  function addClickEvents() {
    const epoch = renderInteractionEpoch;
    nodeElements.on("click", function (event, clickedNode) {
      if (
        epoch !== renderInteractionEpoch ||
        !graph.isRenderedOccurrenceCurrent(clickedNode)
      ) {
        return;
      }
      executeModules(clickedNode, event);

      // manual double clicker // helper for iphone 6 etc...
      if (touchDevice === true && doubletap(event) === true) {
        event.stopPropagation();
        if (editMode === true) {
          clickedNode.raiseDoubleClickEdit(defaultIriValue(clickedNode));
        }
      }
    });

    nodeElements.on("dblclick", function (event, clickedNode) {
      if (
        epoch !== renderInteractionEpoch ||
        !graph.isRenderedOccurrenceCurrent(clickedNode)
      ) {
        return;
      }
      event.stopPropagation();
      if (editMode === true) {
        clickedNode.raiseDoubleClickEdit(defaultIriValue(clickedNode));
      }
    });

    labelGroupElements
      .selectAll(".label")
      .on("click", function (event, clickedProperty) {
        if (
          epoch !== renderInteractionEpoch ||
          !graph.isRenderedOccurrenceCurrent(clickedProperty)
        ) {
          return;
        }
        executeModules(clickedProperty, event);

        // this is for enviroments that do not define dblClick function;
        if (touchDevice === true && doubletap(event) === true) {
          event.stopPropagation();
          if (editMode === true) {
            clickedProperty.raiseDoubleClickEdit(
              defaultIriValue(clickedProperty),
            );
          }
        }

        // currently removed the selection of an element to invoke the dragger
        // if (editMode===true && clickedProperty.editingTextElement!==true) {
        //     return;
        //      // We say that Datatype properties are not allowed to have domain range draggers
        //      if (clickedProperty.focused() && clickedProperty.type() !== "owl:DatatypeProperty") {
        //          shadowClone.setParentProperty(clickedProperty);
        //          rangeDragger.setParentProperty(clickedProperty);
        //          rangeDragger.hideDragger(false);
        //          rangeDragger.addMouseEvents();
        //          domainDragger.setParentProperty(clickedProperty);
        //          domainDragger.hideDragger(false);
        //          domainDragger.addMouseEvents();
        //
        //          if (clickedProperty.domain()===clickedProperty.range()){
        //              clickedProperty.labelObject().increasedLoopAngle=true;
        //              recalculatePositions();
        //
        //          }
        //
        //      } else if (clickedProperty.focused() && clickedProperty.type() === "owl:DatatypeProperty") {
        //          shadowClone.setParentProperty(clickedProperty);
        //          rangeDragger.setParentProperty(clickedProperty);
        //          rangeDragger.hideDragger(true);
        //          rangeDragger.addMouseEvents();
        //          domainDragger.setParentProperty(clickedProperty);
        //          domainDragger.hideDragger(false);
        //          domainDragger.addMouseEvents();
        //
        //      }
        //      else {
        //          rangeDragger.hideDragger(true);
        //          domainDragger.hideDragger(true);
        //          if (clickedProperty.domain()===clickedProperty.range()){
        //              clickedProperty.labelObject().increasedLoopAngle=false;
        //              recalculatePositions();
        //
        //          }
        //      }
        //  }
      });
    labelGroupElements
      .selectAll(".label")
      .on("dblclick", function (event, clickedProperty) {
        if (
          epoch !== renderInteractionEpoch ||
          !graph.isRenderedOccurrenceCurrent(clickedProperty)
        ) {
          return;
        }
        event.stopPropagation();
        if (editMode === true) {
          clickedProperty.raiseDoubleClickEdit(
            defaultIriValue(clickedProperty),
          );
        }
      });
  }

  function defaultIriValue(element) {
    // get the iri of that element;
    if (ontologyEditingState.getGeneralMetaObject().iri) {
      const str2Compare =
        ontologyEditingState.getGeneralMetaObject().iri + element.id();
      return element.iri() === str2Compare;
    }
    return false;
  }

  /** Adjusts the containers current scale and position. */
  function zoomed(event) {
    if (forceNotZooming === true) {
      syncZoomState();
      return;
    }

    let zoomEventByMWheel = false;
    if (event.sourceEvent) {
      if (event.sourceEvent.deltaY) {
        zoomEventByMWheel = true;
      }
    }
    if (zoomEventByMWheel === false) {
      if (transformAnimation === true) {
        return;
      }
      if (
        !event.transform ||
        !updateViewportState(
          [event.transform.x, event.transform.y],
          event.transform.k,
          false,
        )
      ) {
        syncZoomState();
        return;
      }
      graphContainer.attr("transform", viewportTransformString());
      updateHaloRadius();
      panCache?.viewportChanged();
      reportViewportChanged();
      return;
    }
    /** animate the transition **/
    if (
      !event.transform ||
      !updateViewportState(
        [event.transform.x, event.transform.y],
        event.transform.k,
        false,
      )
    ) {
      syncZoomState();
      return;
    }
    graphContainer
      .transition()
      .tween("attr.translate", function () {
        return function (t) {
          transformAnimation = true;
          const svgNode = graphContainer.node()
            ? graphContainer.node().parentNode
            : null;
          if (svgNode && svgNode.__zoom) {
            updateViewportState(
              [svgNode.__zoom.x, svgNode.__zoom.y],
              svgNode.__zoom.k,
              false,
            );
          } else {
            // fallback: parse from attribute
            const transformAttr = graphContainer.attr("transform") || "";
            const matchTranslate = transformAttr.match(
              /translate\(([^,)]+)[,\s]+([^)]+)\)/,
            );
            const matchScale = transformAttr.match(/scale\(([^)]+)\)/);
            if (matchTranslate) {
              const parsedScale = matchScale
                ? parseFloat(matchScale[1])
                : zoomFactor;
              updateViewportState(
                [parseFloat(matchTranslate[1]), parseFloat(matchTranslate[2])],
                parsedScale,
                false,
              );
            }
          }
          updateHaloRadius();
          reportViewportChanged();
        };
      })
      .on("end interrupt cancel", function () {
        transformAnimation = false;
        panCache?.refresh();
      })
      .attr("transform", viewportTransformString())
      .ease(d3.easeLinear)
      .duration(250);
  } // end of zoomed function

  function redrawGraph() {
    remove();

    graphContainer = d3
      .select(renderedGraphSettings.graphContainerElement())
      .append("svg")
      .classed("vowlGraph", true)
      .attr("width", renderedGraphSettings.width())
      .attr("height", renderedGraphSettings.height())
      .append("g");
    bindViewportInteractions();
    const scene = graphContainer.node();
    panCache = createRenderedGraphPanCache({
      svg: scene.parentNode,
      scene,
      isStable: () => {
        const layout = readLayoutStatus();
        return (
          hasActiveRenderInteractions &&
          !editMode &&
          activeDragIdentifiers.size === 0 &&
          !transformAnimation &&
          !continuousZoomDirection &&
          !graphContainer.classed("is-render-pending") &&
          (layout.isPaused || layout.hasEnded)
        );
      },
      readViewport: () => ({
        x: graphTranslation[0],
        y: graphTranslation[1],
        k: zoomFactor,
      }),
    });
    selectedOccurrenceExpansion = selectedOccurrenceExpansionElement
      ? createSelectedOccurrenceExpansion({
          expansionElement: selectedOccurrenceExpansionElement,
          sceneElement: scene,
          readViewportSize: () => ({
            widthPx: renderedGraphSettings.width(),
            heightPx: renderedGraphSettings.height(),
          }),
        })
      : undefined;
  }

  function bindViewportInteractions() {
    const svgGraph = d3.select(graphContainer.node().parentNode).call(zoom);
    const backgroundSelection = createBackgroundSelectionGesture({
      isBackground: (target) =>
        target === svgGraph.node() || target === graphContainer.node(),
      clear: () => graph.selectOccurrence(null),
      mouseThresholdPx: zoom.clickDistance(),
      touchThresholdPx: zoom.tapDistance(),
    });
    svgGraph
      .on("pointerdown.selection", (event) => backgroundSelection.down(event))
      .on("pointermove.selection", (event) => backgroundSelection.move(event))
      .on("pointerup.selection", (event) => backgroundSelection.up(event))
      .on("pointercancel.selection", (event) =>
        backgroundSelection.cancel(event),
      )
      .on("click.selection", (event) => backgroundSelection.click(event));
    svgGraph.on("mouseleave", clearAllHover);
    svgGraph.on("pointerleave", clearAllHover);
    originalD3_dblClickFunction = svgGraph.on("dblclick.zoom");
    originalD3_touchZoomFunction = svgGraph.on("touchstart.zoom");
    if (originalD3_touchZoomFunction) {
      svgGraph.on("touchstart.zoom", touchzoomed);
    }
    if (editMode === true) {
      svgGraph.on("dblclick.zoom", graph.modified_dblClickFunction);
    } else {
      svgGraph.on("dblclick.zoom", originalD3_dblClickFunction);
    }
  }

  function generateEditElements() {
    addDataPropertyGroupElement = editContainer
      .append("g")
      .classed("hidden-in-export", true)
      .classed("hidden", true)
      .classed("addDataPropertyElement", true)
      .attr("transform", "translate(" + 0 + "," + 0 + ")");

    addDataPropertyGroupElement
      .append("circle")
      // .classed("deleteElement", true)
      .attr("r", 12)
      .attr("cx", 0)
      .attr("cy", 0)
      .append("title")
      .text("Add Datatype Property");

    addDataPropertyGroupElement
      .append("line")
      // .classed("deleteElementIcon ",true)
      .attr("x1", -8)
      .attr("y1", 0)
      .attr("x2", 8)
      .attr("y2", 0)
      .append("title")
      .text("Add Datatype Property");

    addDataPropertyGroupElement
      .append("line")
      // .classed("deleteElementIcon",true)
      .attr("x1", 0)
      .attr("y1", -8)
      .attr("x2", 0)
      .attr("y2", 8)
      .append("title")
      .text("Add Datatype Property");

    if (renderedGraphSettings.useAccuracyHelper()) {
      addDataPropertyGroupElement
        .append("circle")
        .attr("r", 15)
        .attr("cx", -7)
        .attr("cy", 7)
        .classed("superHiddenElement", true)
        .classed(
          "superOpacityElement",
          !renderedGraphSettings.showDraggerObject(),
        );
    }

    deleteGroupElement = editContainer
      .append("g")
      .classed("hidden-in-export", true)
      .classed("hidden", true)
      .classed("deleteParentElement", true)
      .attr("transform", "translate(" + 0 + "," + 0 + ")");

    deleteGroupElement
      .append("circle")
      .attr("r", 12)
      .attr("cx", 0)
      .attr("cy", 0)
      .append("title")
      .text("Delete This Node");

    const crossLen = 5;
    deleteGroupElement
      .append("line")
      .attr("x1", -crossLen)
      .attr("y1", -crossLen)
      .attr("x2", crossLen)
      .attr("y2", crossLen)
      .append("title")
      .text("Delete This Node");

    deleteGroupElement
      .append("line")
      .attr("x1", crossLen)
      .attr("y1", -crossLen)
      .attr("x2", -crossLen)
      .attr("y2", crossLen)
      .append("title")
      .text("Delete This Node");

    if (renderedGraphSettings.useAccuracyHelper()) {
      deleteGroupElement
        .append("circle")
        .attr("r", 15)
        .attr("cx", 7)
        .attr("cy", -7)
        .classed("superHiddenElement", true)
        .classed(
          "superOpacityElement",
          !renderedGraphSettings.showDraggerObject(),
        );
    }
  }

  graph.getUnfilteredData = function () {
    return unfilteredData;
  };

  function redrawContent(reuse = false) {
    if (!graphContainer) {
      return;
    }
    if (!reuse) {
      drawingPresentation = undefined;
    }
    return drawContent(reuse);
  }

  function drawContent(reuse) {
    // Empty the graph container
    if (!reuse) {
      graphContainer.selectAll("*").remove();
    }
    const labels = new Set([
      ...(classNodes ?? []),
      ...(labelNodes ?? []).flatMap((label) => [
        label.property(),
        label.property().inverse(),
      ]),
    ]);
    // These are width hints, not a second label-rendering rule. Native probes
    // handle any omitted/specialized text during drawing. Body probe styles and
    // fonts remain unchanged throughout this synchronous SVG-only operation.
    const requests = [];
    for (const element of labels) {
      if (!element) {
        continue;
      }
      if (reuse && !canonicalElements.dirty.has(element)) {
        continue;
      }
      requests.push(
        { text: element.labelForCurrentLanguage(), textStyle: "text" },
        { text: element.equivalentsString?.(), textStyle: "text" },
        { text: element.indicationString(), textStyle: "subtext" },
      );
      const count = element.individuals?.().length;
      if (count) {
        requests.push({ text: String(count), textStyle: "instance-count" });
      }
    }
    return textTools.withMeasurementBatch(
      requests,
      () =>
        withTextLayoutBatch(graphContainer.node().ownerDocument, () =>
          drawMeasuredContent(reuse),
        ),
      graphContainer.node().ownerDocument,
    );
  }

  // Constructor types and admitted occurrence IDs are strings. Prefix the
  // type's UTF-16 length so delimiters inside either string cannot collide.
  const primitiveKey = (element) => {
    const type = element.type();
    return type.length + ":" + type + element.id();
  };
  function bindPrimitiveGroups(container, selector, data, key, className) {
    const token = selector.slice(1);
    const update = container
      .selectAll(function () {
        return Array.from(this.childNodes).filter(
          (node) => node.nodeType === 1 && node.classList.contains(token),
        );
      })
      .data(data, key);
    update
      .exit()
      .each(function (element) {
        d3.select(this).interrupt().on(".drag", null);
        d3.select(this).selectAll("*").interrupt();
        if (className === "link") {
          element.property().markerElement()?.remove();
          element.inverse()?.markerElement()?.remove();
        }
      })
      .remove();
    const result = update
      .enter()
      .append("g")
      .classed(className, true)
      .merge(update);
    // The same keyed join also restores canonical order after hover foregrounding.
    // Move only out-of-order children, retaining unchanged DOM and native text.
    orderChildren(container, result.nodes());
    return result;
  }

  function orderChildren(container, ordered) {
    for (let index = ordered.length - 1; index >= 0; index--) {
      const next = ordered[index + 1] ?? null;
      if (ordered[index].nextSibling !== next) {
        container.node().insertBefore(ordered[index], next);
      }
    }
  }

  function drawMeasuredContent(reuse) {
    if (!reuse) {
      // Last container -> elements of this container overlap others
      linkContainer = graphContainer.append("g").classed("linkContainer", true);
      cardinalityContainer = graphContainer
        .append("g")
        .classed("cardinalityContainer", true);
      labelContainer = graphContainer
        .append("g")
        .classed("labelContainer", true);
      nodeContainer = graphContainer.append("g").classed("nodeContainer", true);

      // adding editing Elements
      draggerPathLayer = graphContainer
        .append("g")
        .classed("linkContainer", true);
      draggerLayer = graphContainer.append("g").classed("editContainer", true);
      editContainer = graphContainer.append("g").classed("editContainer", true);

      draggerPathLayer.classed("hidden-in-export", true);
      editContainer.classed("hidden-in-export", true);
      draggerLayer.classed("hidden-in-export", true);

      // Add an extra container for all markers
      markerContainer = linkContainer.append("defs");
    }
    draggerPathLayer.selectAll("*").remove();
    draggerLayer.selectAll("*").remove();
    editContainer.selectAll("*").remove();
    const drElement = draggerLayer
      .selectAll(".node")
      .data(draggerObjectsArray)
      .enter()
      .append("g")
      .classed("node", true)
      .classed("hidden-in-export", true)
      .attr("id", function (d) {
        return d.id();
      })
      .call(dragBehaviour);
    drElement.each(function (node) {
      node.svgRoot(d3.select(this));
      node.svgPathLayer(draggerPathLayer);
      if (node.type() === "shadowClone") {
        node.drawClone();
        node.hideClone(true);
      } else {
        node.drawNode();
        node.hideDragger(true);
      }
    });
    generateEditElements();

    // Draw nodes

    if (classNodes === undefined) {
      classNodes = [];
    }

    nodeElements = bindPrimitiveGroups(
      nodeContainer,
      ".node",
      classNodes,
      primitiveKey,
      "node",
    )
      .attr("id", function (d) {
        return d.id();
      })
      .call(dragBehaviour);
    nodeElements.each(function (node) {
      if (reuse && !canonicalElements.dirty.has(node)) {
        // New drawings bind during draw(); retained DOM needs the new epoch.
        node.addMouseListeners();
        return;
      }
      d3.select(this).selectAll("*").remove();
      node.draw(d3.select(this));
    });

    if (labelNodes === undefined) {
      labelNodes = [];
    }

    // Compute the final stacking order before joining. Prepending subclasses
    // after a canonical-order join would move every retained subclass twice.
    const subclassLabels = [];
    const otherLabels = [];
    for (const label of labelNodes) {
      if (label.property().labelVisible() || label.inverse()?.labelVisible()) {
        (elementTools.isRdfsSubClassOf(label.property())
          ? subclassLabels
          : otherLabels
        ).push(label);
      }
    }
    // Preserve the existing reverse subclass order below all other labels.
    labelGroupElements = bindPrimitiveGroups(
      labelContainer,
      ".labelGroup",
      [...subclassLabels.reverse(), ...otherLabels],
      (label) => primitiveKey(label.property()),
      "labelGroup",
    ).call(dragBehaviour);

    labelGroupElements.each(function (label) {
      if (
        reuse &&
        this.childNodes.length &&
        !canonicalElements.dirty.has(label.property()) &&
        !canonicalElements.dirty.has(label.inverse())
      ) {
        label.property().addMouseListeners();
        label.inverse()?.addMouseListeners();
        return;
      }
      d3.select(this).selectAll("*").remove();
      const success = label.draw(d3.select(this));
      label.property().labelObject(label);
      // Remove empty groups without a label.
      if (!success) {
        d3.select(this).remove();
      }
    });
    if (properties === undefined) {
      properties = [];
    }
    // Draw cardinality elements
    cardinalityElements = bindPrimitiveGroups(
      cardinalityContainer,
      ".cardinality",
      properties.filter((property) => property.generateCardinalityText()),
      primitiveKey,
      "cardinality",
    );

    cardinalityElements.each(function (property) {
      if (
        reuse &&
        this.childNodes.length &&
        !canonicalElements.dirty.has(property)
      ) {
        return;
      }
      d3.select(this).selectAll("*").remove();
      const success = property.drawCardinality(d3.select(this));

      // Remove empty groups without a label.
      if (!success) {
        d3.select(this).remove();
      }
    });
    // Draw links
    if (links === undefined) {
      links = [];
    }
    if (reuse) {
      const currentProperties = new Set(properties);
      markerContainer
        .selectAll("marker")
        .filter((property) => !currentProperties.has(property))
        .remove();
    }
    linkGroups = bindPrimitiveGroups(
      linkContainer,
      ".link",
      links,
      (link) => primitiveKey(link.property()),
      "link",
    );

    linkGroups.each(function (link) {
      if (reuse && link.pathObj()?.node()?.parentNode === this) {
        return;
      }
      d3.select(this).selectAll("*").remove();
      link.draw(d3.select(this), markerContainer);
    });
    orderChildren(
      markerContainer,
      links.flatMap((link) =>
        [link.property(), link.inverse()].flatMap((property) => {
          const marker = property?.markerElement()?.node();
          return marker?.parentNode === markerContainer.node() ? [marker] : [];
        }),
      ),
    );
    linkPathElements = linkGroups.selectAll("path");
    // Select the path for direct access to receive a better performance
    addClickEvents();
  }

  function remove() {
    panCache?.dispose();
    panCache = undefined;
    selectedOccurrenceExpansion?.dispose();
    selectedOccurrenceExpansion = undefined;
    if (graphContainer) {
      // Select the parent element because the graph container is a group (e.g. for zooming)
      d3.select(graphContainer.node().parentNode).remove();
    }
  }

  initializeGraph(); // << call the initialization function

  graph.resizeViewport = function (viewport) {
    const sizeChanged =
      renderedGraphSettings.width() !== viewport.widthPx ||
      renderedGraphSettings.height() !== viewport.heightPx;
    renderedGraphSettings.width(viewport.widthPx);
    renderedGraphSettings.height(viewport.heightPx);
    // Viewport geometry is presentation state. Keep the current simulation's
    // alpha, timer and positions when a dialog or dock changes the viewport.
    force.size([viewport.widthPx, viewport.heightPx]);
    occludedLeftWidthPx = viewport.occludedLeftWidthPx;
    touchDevice = viewport.isTouchDevice;
    if (!hasMeasuredViewport && viewport.widthPx > 0 && viewport.heightPx > 0) {
      defaultZoom = Math.min(viewport.widthPx, viewport.heightPx) / 1000;
      hasMeasuredViewport = true;
    }
    if (graphContainer?.node()) {
      const svgElement = d3.select(graphContainer.node().parentNode);
      svgElement.attr("width", renderedGraphSettings.width());
      svgElement.attr("height", renderedGraphSettings.height());
      graphContainer.attr("transform", viewportTransformString());
      if (sizeChanged) {
        panCache?.invalidate();
        panCache?.refresh();
        selectedOccurrenceExpansion?.viewportResized();
      }
    }

    return {
      width: renderedGraphSettings.width(),
      height: renderedGraphSettings.height(),
    };
  };

  graph.initializeSvgRoot = function () {
    force.stop();
    redrawGraph();
  };

  // The charge a force simulation needs is derived from the distances it is
  // laying out, so the derivation lives here rather than in the control that
  // asks for a distance. The control states a distance; the renderer decides
  // what that means for the simulation.
  const DEFAULT_FORCE_LAYOUT_CHARGE = renderedGraphSettings.charge();
  const DEFAULT_CLASS_DISTANCE_PX = renderedGraphSettings.classDistance();

  graph.setForceLayoutDistances = function (requestedDistances) {
    if (requestedDistances.classDistancePx !== undefined) {
      renderedGraphSettings.classDistance(requestedDistances.classDistancePx);
    }
    if (requestedDistances.datatypeDistancePx !== undefined) {
      renderedGraphSettings.datatypeDistance(
        requestedDistances.datatypeDistancePx,
      );
    }
    if (requestedDistances.loopDistancePx !== undefined) {
      renderedGraphSettings.loopDistance(requestedDistances.loopDistancePx);
    }
    const greatestDistance = Math.max(
      renderedGraphSettings.classDistance(),
      renderedGraphSettings.datatypeDistance(),
    );
    renderedGraphSettings.charge(
      (DEFAULT_FORCE_LAYOUT_CHARGE * greatestDistance) /
        DEFAULT_CLASS_DISTANCE_PX,
    );
    graph.updateStyle();
  };

  // A reader asking for a reset states an intent; deciding what the
  // visualization returns to is the renderer's business, which is why the
  // charge, gravity and link strength appear here and in no request shape.
  graph.resetVisualization = function () {
    graph.resetSearchHighlight();
    focuser.reset();
    renderedGraphSettings.charge(RENDERED_GRAPH_CONFIGURATION_DEFAULTS.charge);
    renderedGraphSettings.gravity(
      RENDERED_GRAPH_CONFIGURATION_DEFAULTS.gravity,
    );
    renderedGraphSettings.linkStrength(
      RENDERED_GRAPH_CONFIGURATION_DEFAULTS.linkStrength,
    );
    // The runtime applies shared distance defaults after this native reset.
    graph.reset();
  };

  graph.updateStyle = function () {
    panCache?.invalidate();
    refreshGraphStyle();
    if (
      renderedGraphEventPort.isOntologyRenderable() === false ||
      paused === true
    ) {
      force.stop();
    } else {
      force.start();
    }
    panCache?.refresh();
  };

  graph.withLiveSvgDrawing = (callback) =>
    panCache ? panCache.withLiveDrawing(callback) : callback();

  // The adapter transfers its owned, deeply frozen drawing. Recovery transfers
  // a private reconstructed copy. Neither caller mutates that drawing later;
  // live positions and editing state belong to the materialized primitives.
  function prepareCanonicalDrawing(drawing, sameRevision = false) {
    const { center, zoom: scale } = drawing.camera;
    const translation = [
      renderedGraphSettings.width() / 2 - scale * center.x,
      renderedGraphSettings.height() / 2 - scale * center.y,
    ];
    if (
      !isFinitePoint(center) ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !translation.every(Number.isFinite)
    ) {
      throw new TypeError(
        "Canonical camera cannot be represented in this viewport.",
      );
    }
    const presentation = readDrawingPresentation(
      graphContainerElement.ownerDocument,
    );
    const reuse =
      sameRevision &&
      canonicalElements &&
      ![...canonicalElements.nodes, ...canonicalElements.properties].some(
        (element) => element.editingTextElement,
      ) &&
      canReuseCanonicalDrawing(
        acceptedDrawing,
        drawing,
        drawingPresentation,
        presentation,
      );
    return {
      elements: createCanonicalRenderElements(
        graph,
        drawing,
        reuse ? canonicalElements : undefined,
      ),
      drawing,
      presentation,
      reuse,
      scale,
      translation,
    };
  }

  function applyCanonicalDisplay(display) {
    renderedGraphSettings.compactNotation(display.compactNotation);
    renderedGraphSettings
      .colorExternalsModule()
      .enabled(display.externalColoring);
  }

  function spaceFreshDrawing() {
    const points = spaceInitialNodeFootprints(
      classNodes.map((node, index) => ({
        index,
        x: node.x,
        y: node.y,
        // Rectangular labels are sized by the native text pass before this
        // boundary; their enclosing disk also protects diagonal clearances.
        radius:
          node.renderType() === "rect"
            ? Math.hypot(node.width() / 2, node.height() / 2)
            : node.actualRadius(),
        datatype: elementTools.isDatatype(node),
      })),
      {
        classDistancePx: renderedGraphSettings.classDistance(),
        datatypeDistancePx: renderedGraphSettings.datatypeDistance(),
      },
    );
    const movements = new Map();
    for (const point of points) {
      const node = classNodes[point.index];
      const dx = point.x - node.x;
      const dy = point.y - node.y;
      movements.set(node, { x: dx, y: dy });
      node.x = point.x;
      node.y = point.y;
      node.px += dx;
      node.py += dy;
    }
    // Carry each label with its endpoints, preserving loop/parallel offsets.
    for (const label of labelNodes) {
      const a = movements.get(label.link().domain());
      const b = movements.get(label.link().range());
      const dx = (a.x + b.x) / 2;
      const dy = (a.y + b.y) / 2;
      label.x += dx;
      label.y += dy;
      label.px += dx;
      label.py += dy;
    }
    recalculatePositions();
  }

  /** Mount an owned drawing; the caller must not mutate it after transfer. */
  graph.load = function (
    loadGeneration,
    { isPaused = true, canonicalDrawing, prepareInitialDrawing = false } = {},
  ) {
    // Validate and materialize the canonical drawing before retiring mounted data.
    const candidate = prepareCanonicalDrawing(canonicalDrawing);
    canonicalElements = candidate.elements;
    acceptedDrawing = candidate.drawing;
    applyCanonicalDisplay(canonicalDrawing.display);
    paused = isPaused;
    // Native drag/zoom closures retain active gesture bookkeeping. Each mount
    // owns fresh behaviours after the previous mount released its listeners.
    hasActiveRenderInteractions = true;
    createInteractionBehaviours();
    redrawGraph();
    const publishLayoutState = () => {
      renderedGraphEventPort.publishGraphLayoutState(
        loadGeneration,
        readLayoutStatus(),
      );
      panCache?.refresh();
    };
    force
      .on("tick.runtimeLayout", publishLayoutState)
      .on("end.runtimeLayout", publishLayoutState);
    force.stop();
    loadGraphData(candidate.elements);
    installCanonicalRenderPlacements(candidate.elements);
    refreshGraphData();
    for (let i = 0; i < labelNodes.length; i++) {
      const label = labelNodes[i];
      if (label.property().x && label.property().y) {
        label.x = label.property().x;
        label.y = label.property().y;
        // also set the prev position of the label
        label.px = label.x;
        label.py = label.y;
      }
    }
    // The placement pass already built the links, labels and force arrays.
    // Draw those same objects instead of rebuilding them before first paint.
    if (prepareGraphDraw()) {
      drawCurrentGraphData();
    }
    if (prepareInitialDrawing) {
      spaceFreshDrawing();
    }
    {
      // Canonical drawings already have complete placements. Present them
      // immediately even when layout is running; throttled simulation ticks
      // must not hold the document's first paint hostage.
      updateRenderingDuringSimulation = true;
      initialLoad = false;
      finishedLoadingSequence = true;
      graphContainer.classed("is-render-pending", false);
      force.on(
        "tick",
        showFPS ? recalculatePositionsWithFPS : recalculatePositions,
      );
      renderedGraphEventPort.publishRenderProgress(100);
      if (centerGraphViewOnLoad && force.nodes().length > 0) {
        centerGraphViewOnLoad = false;
        graph.zoomAndCenterGraph();
      }
    }
    graph.setViewportTransform(candidate.scale, candidate.translation);
    drawingPresentation = candidate.presentation;
    panCache?.refresh();
    if (prepareInitialDrawing && !paused) {
      // Keep the complete seed available for the adapter's first-paint barrier.
      // Stopping the timer preserves alpha, positions and the user's run intent.
      force.stop();
      const initialAlpha = force.alpha();
      const epoch = renderInteractionEpoch;
      let pending = true;
      return () => {
        if (!pending) {
          return;
        }
        pending = false;
        if (
          hasActiveRenderInteractions &&
          renderInteractionEpoch === epoch &&
          acceptedDrawing === candidate.drawing &&
          !paused &&
          force.alpha() === initialAlpha
        ) {
          force.resume();
        }
      };
    }
  };

  /** Revise from an owned drawing, retaining it unchanged for reuse/recovery. */
  graph.applyCanonicalDrawingRevision = function (
    drawing,
    { sameRevision = false } = {},
  ) {
    if (!canonicalElements) {
      throw new Error("No canonical drawing is mounted.");
    }
    // Validate and materialize before invalidating the current interactions.
    const candidate = prepareCanonicalDrawing(drawing, sameRevision);
    panCache?.invalidate();
    const previous = {
      drawing: acceptedDrawing,
      state: graph.readCanonicalDrawingState(),
      motion: new Map(
        arrangedElements().map(({ rendererKey, position }) => [
          rendererKey,
          Object.fromEntries(
            ["x", "y", "px", "py", "vx", "vy", "fx", "fy"].map((field) => [
              field,
              position[field],
            ]),
          ),
        ]),
      ),
      scale: zoomFactor,
      translation: [...graphTranslation],
      display: {
        compactNotation: renderedGraphSettings.compactNotation(),
        externalColoring: renderedGraphSettings
          .colorExternalsModule()
          .enabled(),
      },
    };
    renderInteractionEpoch++;
    releaseOwnedMouseGesture(activeMouseDrag);
    activeMouseDrag = undefined;
    createInteractionBehaviours(zoom);
    bindViewportInteractions();
    clearAllHover();
    removeEditElements();
    retireEditorOwnership();
    function install(prepared, display) {
      canonicalElements = prepared.elements;
      acceptedDrawing = prepared.drawing;
      installCanonicalRenderPlacements(prepared.elements);
      unfilteredData = {
        nodes: prepared.elements.nodes,
        properties: prepared.elements.properties,
      };
      applyCanonicalDisplay(display);
      refreshOntologyMetadata();
      refreshGraphData(prepared.reuse);
      drawCurrentGraphData(prepared.reuse);
      graph.setViewportTransform(prepared.scale, prepared.translation);
      drawingPresentation = prepared.presentation;
    }
    try {
      install(candidate, drawing.display);
    } catch (error) {
      // A DOM/layout failure can happen after the candidate has replaced some
      // primitives. Reinstall the accepted primitives, including their live
      // placement and pin state, before reporting the failed revision.
      try {
        const recoveredDrawing = structuredClone(previous.drawing);
        const placements = new Map(
          previous.state.placements.map((placement) => [
            placement.occurrence,
            placement,
          ]),
        );
        for (const row of [
          ...recoveredDrawing.nodes,
          ...recoveredDrawing.labels,
        ]) {
          const placement = placements.get(row.occurrence);
          if (placement) {
            row.position = placement.position;
            row.pinned = placement.pinned;
          }
        }
        recoveredDrawing.camera = previous.state.camera;
        const recovered = prepareCanonicalDrawing(recoveredDrawing);
        install(recovered, previous.display);
        for (const { rendererKey, position } of arrangedElements()) {
          const motion = previous.motion.get(rendererKey);
          if (motion) {
            Object.assign(position, motion);
          }
        }
      } catch (recoveryError) {
        const failure = new AggregateError(
          [error, recoveryError],
          "Canonical drawing revision and recovery both failed.",
        );
        failure.code = "CANONICAL_DRAWING_RECOVERY_FAILED";
        throw failure;
      }
      throw error;
    }
  };

  graph.readCanonicalDrawingBindings = function () {
    return canonicalElements
      ? structuredClone(canonicalElements.bindings)
      : new Map();
  };

  // Capture only authoritative occurrence placements. Routing decorations are
  // renderer geometry; hidden placements remain owned by the application scene.
  graph.readCanonicalDrawingState = function () {
    if (!canonicalElements) {
      throw new Error("No canonical drawing is mounted.");
    }
    return {
      placements: arrangedElements().flatMap(({ element, position }) =>
        [element, element.inverse?.()].filter(Boolean).flatMap((owner) => {
          const binding = canonicalElements.bindings.get(owner.id());
          return binding?.positionable
            ? [
                {
                  occurrence: binding.label ?? binding.occurrence,
                  position: { x: position.x, y: position.y },
                  pinned: owner.pinned() === true,
                },
              ]
            : [];
        }),
      ),
      camera: {
        center: {
          x:
            (renderedGraphSettings.width() / 2 - graphTranslation[0]) /
            zoomFactor,
          y:
            (renderedGraphSettings.height() / 2 - graphTranslation[1]) /
            zoomFactor,
        },
        zoom: zoomFactor,
      },
    };
  };

  function updateNodeMap() {
    nodeMap = [];
    let node;
    for (let j = 0; j < force.nodes().length; j++) {
      node = force.nodes()[j];
      if (node.id) {
        nodeMap[node.id()] = j;
        // check for equivalents
        const eqs = node.equivalents();
        if (eqs.length > 0) {
          for (let e = 0; e < eqs.length; e++) {
            const eqObject = eqs[e];
            nodeMap[eqObject.id()] = j;
          }
        }
      }
      if (node.property) {
        nodeMap[node.property().id()] = j;
        const inverse = node.inverse();
        if (inverse) {
          nodeMap[inverse.id()] = j;
        }
      }
    }
  }

  function updateHaloStyles() {
    let haloElement;
    let halo;
    let node;
    for (let j = 0; j < force.nodes().length; j++) {
      node = force.nodes()[j];
      if (node.id) {
        haloElement = node.getHalos();
        if (haloElement) {
          halo = haloElement.selectAll(".searchResultA");
          halo.classed("searchResultA", false);
          halo.classed("searchResultB", true);
        }
      }

      if (node.property) {
        haloElement = node.property().getHalos();
        if (haloElement) {
          halo = haloElement.selectAll(".searchResultA");
          halo.classed("searchResultA", false);
          halo.classed("searchResultB", true);
        }
      }
    }
  }

  function prepareGraphDraw() {
    clearAllHover();
    return renderedGraphEventPort.isOntologyRenderable() !== false;
  }

  graph.update = function () {
    if (!prepareGraphDraw()) {
      return;
    }

    refreshGraphData();
    drawCurrentGraphData();
  };

  function drawCurrentGraphData(reuse = false) {
    // update node map
    updateNodeMap();

    refreshGraphStyle();
    force.start();
    redrawContent(reuse);
    graph.updatePulseIds(nodeArrayForPulse);
    updateHaloStyles();
    // Rebuilding the SVG must draw the current arrangement immediately. A
    // paused graph has no future force tick to position its new elements.
    recalculatePositions();
    if (paused) {
      force.stop();
    }
    canonicalElements?.dirty.clear();
  }

  graph.paused = function (p) {
    if (!arguments.length) {
      return paused;
    }
    paused = p;
    // Resuming re-energises the layout on purpose. A reader who drags an
    // element while the graph is paused expects it to relax back into place
    // when they resume, which needs alpha, not merely a restarted timer.
    graph.updateStyle();
    return graph;
  };
  graph.reset = function () {
    // window size
    const w = 0.5 * renderedGraphSettings.width();
    const h = 0.5 * renderedGraphSettings.height();
    // computing initial translation for the graph due tue the dynamic default zoom level
    const tx = w - defaultZoom * w;
    const ty = h - defaultZoom * h;
    updateViewportState([tx, ty], defaultZoom);
    graphContainer
      ?.interrupt()
      .attr(
        "transform",
        viewportTransform.toSvgTransform(defaultZoom, [tx, ty]),
      );
  };

  /** --------------------------------------------------------- **/
  /** -- data related handling                               -- **/
  /** --------------------------------------------------------- **/

  // removes data when data could not be loaded
  graph.clearGraphData = function () {
    force.stop();

    if (graphContainer) {
      redrawGraph();
    }
  };

  graph.updateProgressBarMode = function () {
    // Progress presentation is controller-owned; the renderer only reports
    // progress through its event port.
  };

  function loadGraphData(prepared) {
    // reset the locate button and previously selected locations and other variables

    force.stop();

    force.nodes([]);
    force.links([]);
    nodeArrayForPulse = [];
    pulseNodeIds = [];
    locationId = 0;

    graph.clearGraphData();

    seenEditorHint = false;
    unfilteredData = {
      nodes: prepared.nodes,
      properties: prepared.properties,
    };
    // fixing class and property id counter for the editor
    eN = unfilteredData.nodes.length + 1;
    eP = unfilteredData.properties.length + 1;

    // using the ids of elements if to ensure that loaded elements will not get the same id;
    for (let p = 0; p < unfilteredData.properties.length; p++) {
      const currentId = unfilteredData.properties[p].id();
      if (currentId.indexOf("objectProperty") !== -1) {
        // could be ours;
        const idStr = currentId.split("objectProperty");
        if (idStr[0].length === 0) {
          const idInt = parseInt(idStr[1]);
          if (eP < idInt) {
            eP = idInt + 1;
          }
        }
      }
    }
    // using the ids of elements if to ensure that loaded elements will not get the same id;
    for (let n = 0; n < unfilteredData.nodes.length; n++) {
      const currentId_Nodes = unfilteredData.nodes[n].id();
      if (currentId_Nodes.indexOf("Class") !== -1) {
        // could be ours;
        const idStr_Nodes = currentId_Nodes.split("Class");
        if (idStr_Nodes[0].length === 0) {
          const idInt_Nodes = parseInt(idStr_Nodes[1]);
          if (eN < idInt_Nodes) {
            eN = idInt_Nodes + 1;
          }
        }
      }
    }

    initialLoad = true;

    // loading handler
    updateRenderingDuringSimulation = true;
    const validOntology = renderedGraphEventPort.isOntologyRenderable();
    if (graphContainer && validOntology === true) {
      updateRenderingDuringSimulation = false;
      renderedGraphEventPort.publishRenderProgress(0);

      if (unfilteredData.nodes.length > 0) {
        graphContainer.classed("is-render-pending", true);
        force.on("tick", hiddenRecalculatePositions);
      } else {
        graphContainer.classed("is-render-pending", false);
        if (showFPS === true) {
          force.on("tick", recalculatePositionsWithFPS);
        } else {
          force.on("tick", recalculatePositions);
        }
        renderedGraphEventPort.publishRenderProgress(100);
        if (renderedGraphEventPort.hasMissingImports()) {
          renderedGraphEventPort.publishRenderWarning(
            "MISSING_IMPORTS",
            "The ontology was rendered with unresolved imports.",
          );
        }
      }

      force.start();
    } else {
      force.stop();
      renderedGraphEventPort.publishRenderWarning(
        "RENDER_FAILED",
        "The ontology could not be rendered.",
      );
    }
    refreshOntologyMetadata();
    centerGraphViewOnLoad = false;
  }

  function refreshOntologyMetadata() {
    ontologyEditingState.clearMetaObject();
    ontologyEditingState.clearGeneralMetaObject();
  }

  // Visibility and topology have already been resolved by the canonical scene.
  function refreshGraphData(reuse = false) {
    classNodes = unfilteredData.nodes;
    properties = unfilteredData.properties;
    liveCanonicalPrimitives = new Set([...classNodes, ...properties]);
    focuser.retainOnly(liveCanonicalPrimitives);
    const colors = reuse
      ? new Map(
          [...liveCanonicalPrimitives].map((element) => [
            element,
            String(element.backgroundColor()),
          ]),
        )
      : undefined;
    renderedGraphSettings.colorExternalsModule().filter(classNodes, properties);
    if (colors) {
      for (const element of liveCanonicalPrimitives) {
        if (colors.get(element) !== String(element.backgroundColor())) {
          canonicalElements.dirty.add(element);
        }
      }
    }
    refreshLinksAndLabels(reuse);
  }

  function refreshLinksAndLabels(reuse) {
    links = linkCreator.createLinks(properties, reuse ? links : undefined);
    labelNodes = links.map(function (link) {
      return link.label();
    });
    liveNodesById = new Map(
      classNodes.map((node) => [String(node.id()), node]),
    );
    liveLabelsById = new Map();
    for (const position of labelNodes) {
      const primary = position.property();
      const inverse = primary.inverse();
      const offset =
        inverse && primary.labelVisible() && inverse.labelVisible()
          ? primary.height() / 2 + 1
          : 0;
      liveLabelsById.set(String(primary.id()), {
        element: primary,
        position,
        offsetY: -offset,
      });
      if (inverse) {
        liveLabelsById.set(String(inverse.id()), {
          element: inverse,
          position,
          offsetY: offset,
        });
      }
    }
    storeLinksOnNodes(classNodes, links);
    setForceLayoutData(classNodes, labelNodes, links);
    // for (var i = 0; i < classNodes.length; i++) {
    //     if (classNodes[i].setRectangularRepresentation)
    //         classNodes[i].setRectangularRepresentation(renderedGraphSettings.rectangularRepresentation());
    // }
  }

  /** --------------------------------------------------------- **/
  /** -- force-layout related functions                      -- **/
  /** --------------------------------------------------------- **/
  function storeLinksOnNodes(nodes, links) {
    const incidence = new Map(nodes.map((node) => [node, []]));
    for (const link of links) {
      const domain = link.domain();
      const range = link.range();
      incidence.get(domain)?.push(link);
      if (range !== domain) {
        incidence.get(range)?.push(link);
      }
    }
    for (const node of nodes) {
      node.links(incidence.get(node));
    }
  }

  function setForceLayoutData(classNodes, labelNodes, links) {
    const d3Links = [];
    for (const link of links) {
      for (const part of link.linkParts()) {
        d3Links.push(part);
      }
    }

    const d3Nodes = [].concat(classNodes).concat(labelNodes);
    setPositionOfOldLabelsOnNewLabels(force.nodes(), labelNodes);

    force.nodes(d3Nodes);
    force.links(d3Links);
  }

  // The label nodes are positioned randomly, because they are created from scratch if the data changes and lose
  // their position information. With this hack the position of old labels is copied to the new labels.
  function setPositionOfOldLabelsOnNewLabels(oldLabelNodes, labelNodes) {
    labelNodes.forEach(function (labelNode) {
      if (Number.isFinite(labelNode.x) && Number.isFinite(labelNode.y)) {
        return;
      }
      for (let i = 0; i < oldLabelNodes.length; i++) {
        const oldNode = oldLabelNodes[i];
        if (oldNode.equals(labelNode)) {
          labelNode.x = oldNode.x;
          labelNode.y = oldNode.y;
          labelNode.px = oldNode.px;
          labelNode.py = oldNode.py;
          break;
        }
      }
    });
  }

  // Applies all options that don't change the graph data.
  function refreshGraphStyle() {
    zoom = zoom.scaleExtent([
      renderedGraphSettings.minMagnification(),
      renderedGraphSettings.maxMagnification(),
    ]);
    if (graphContainer) {
      const svgNode = graphContainer.node()
        ? graphContainer.node().parentNode
        : null;
      if (svgNode) {
        d3.select(svgNode).call(
          zoom.transform,
          d3.zoomIdentity
            .translate(graphTranslation[0], graphTranslation[1])
            .scale(zoomFactor),
        );
      }
    }

    force
      .size([renderedGraphSettings.width(), renderedGraphSettings.height()])
      .charge(function (element) {
        let charge = renderedGraphSettings.charge();
        if (elementTools.isLabel(element)) {
          charge *= 0.8;
        }
        return charge;
      })
      .gravity(renderedGraphSettings.gravity())
      .linkDistance(calculateLinkPartDistance)
      .linkStrength(renderedGraphSettings.linkStrength());

    force.nodes().forEach(function (n) {
      n.frozen(paused);
    });
  }

  function calculateLinkPartDistance(linkPart) {
    const link = linkPart.link();

    if (link.isLoop()) {
      return renderedGraphSettings.loopDistance();
    }

    // divide by 2 to receive the length for a single link part
    let linkPartDistance = getVisibleLinkDistance(link) / 2;
    linkPartDistance += linkPart.domain().actualRadius();
    linkPartDistance += linkPart.range().actualRadius();
    return linkPartDistance;
  }

  function getVisibleLinkDistance(link) {
    if (
      elementTools.isDatatype(link.domain()) ||
      elementTools.isDatatype(link.range())
    ) {
      return renderedGraphSettings.datatypeDistance();
    } else {
      return renderedGraphSettings.classDistance();
    }
  }

  /** --------------------------------------------------------- **/
  /** -- animation functions for the nodes --                   **/
  /** --------------------------------------------------------- **/

  /** --------------------------------------------------------- **/
  /** -- halo and localization functions --                     **/
  /** --------------------------------------------------------- **/
  function updatePropertyHalo(node, property, inverse) {
    if (!property) {
      return;
    }
    if (
      !property.labelVisible() ||
      !highlightedElementIds.includes(property.id())
    ) {
      property.removeHalo();
      return;
    }
    if (
      property.getHalos()?.node()?.parentNode !==
      property.labelElement()?.node()
    ) {
      property.drawHalo();
    }
    if (property.getHalos()) {
      computeDistanceToCenter(node, inverse);
    }
  }

  function updateHaloRadius() {
    if (pulseNodeIds && pulseNodeIds.length > 0) {
      const forceNodes = force.nodes();
      for (let i = 0; i < pulseNodeIds.length; i++) {
        const node = forceNodes[pulseNodeIds[i]];
        if (node) {
          if (node.property) {
            // The shared force point does not merge the two semantic selections.
            updatePropertyHalo(node, node.property(), false);
            updatePropertyHalo(node, node.inverse(), true);
          } else {
            computeDistanceToCenter(node);
          }
        }
      }
    }
  }

  function getScreenCoords(x, y, translate, scale) {
    const xn = translate[0] + x * scale;
    const yn = translate[1] + y * scale;
    return { x: xn, y: yn };
  }

  function getClickedScreenCoords(x, y, translate, scale) {
    const xn = (x - translate[0]) / scale;
    const yn = (y - translate[1]) / scale;
    return { x: xn, y: yn };
  }

  function computeDistanceToCenter(node, inverse) {
    let container = node;
    const w = renderedGraphSettings.width();
    const h = renderedGraphSettings.height();
    let posXY = getScreenCoords(node.x, node.y, graphTranslation, zoomFactor);

    let highlightOfInv = false;

    if (inverse && inverse === true) {
      highlightOfInv = true;
      posXY = getScreenCoords(
        node.x,
        node.y + 20,
        graphTranslation,
        zoomFactor,
      );
    }
    const x = posXY.x;
    const y = posXY.y;
    let nodeIsRect = false;
    let halo;
    let roundHalo;
    let rectHalo;
    let borderPoint_x = 0;
    let borderPoint_y = 0;
    let defaultRadius;
    const offset = 15;
    let radius;

    if (node.property && highlightOfInv === true) {
      if (node.property().inverse()) {
        rectHalo = node.property().inverse().getHalos().select("rect");
      } else {
        if (node.property().getHalos()) {
          rectHalo = node.property().getHalos().select("rect");
        } else {
          node.property().drawHalo();
          rectHalo = node.property().getHalos().select("rect");
        }
      }
      rectHalo.classed("hidden", true);
      if (node.property().inverse()) {
        if (node.property().inverse().getHalos()) {
          roundHalo = node.property().inverse().getHalos().select("circle");
        }
      } else {
        roundHalo = node.property().getHalos().select("circle");
      }
      if (roundHalo.node() === null) {
        radius = node.property().inverse().width() + 15;

        roundHalo = node
          .property()
          .inverse()
          .getHalos()
          .append("circle")
          .classed("searchResultB", true)
          .classed("searchResultA", false)
          .attr("r", radius + 15);
      }
      halo = roundHalo; // swap the halo to be round
      nodeIsRect = true;
      container = node.property().inverse();
    }

    if (node.id) {
      if (!node.getHalos()) {
        return;
      } // something went wrong before
      halo = node.getHalos().select("rect");
      if (halo.node() === null) {
        // this is a round node
        nodeIsRect = false;
        roundHalo = node.getHalos().select("circle");
        defaultRadius = node.actualRadius() + offset;
        roundHalo.attr("r", defaultRadius + offset);
        halo = roundHalo;
      } else {
        // this is a rect node
        nodeIsRect = true;
        rectHalo = node.getHalos().select("rect");
        rectHalo.classed("hidden", true);
        roundHalo = node.getHalos().select("circle");
        if (roundHalo.node() === null) {
          radius = node.width();
          roundHalo = node
            .getHalos()
            .append("circle")
            .classed("searchResultB", true)
            .classed("searchResultA", false)
            .attr("r", radius + offset);
        }
        halo = roundHalo;
      }
    }
    if (node.property && !inverse) {
      if (!node.property().getHalos()) {
        return;
      } // something went wrong before
      rectHalo = node.property().getHalos().select("rect");
      rectHalo.classed("hidden", true);

      roundHalo = node.property().getHalos().select("circle");
      if (roundHalo.node() === null) {
        radius = node.property().width();

        roundHalo = node
          .property()
          .getHalos()
          .append("circle")
          .classed("searchResultB", true)
          .classed("searchResultA", false)
          .attr("r", radius + 15);
      }
      halo = roundHalo; // swap the halo to be round
      nodeIsRect = true;
      container = node.property();
    }

    if (x < 0 || x > w || y < 0 || y > h) {
      // node outside viewport;
      // check for quadrant and get the correct boarder point (intersection with viewport)
      if (x < 0 && y < 0) {
        borderPoint_x = 0;
        borderPoint_y = 0;
      } else if (x > 0 && x < w && y < 0) {
        borderPoint_x = x;
        borderPoint_y = 0;
      } else if (x > w && y < 0) {
        borderPoint_x = w;
        borderPoint_y = 0;
      } else if (x > w && y > 0 && y < h) {
        borderPoint_x = w;
        borderPoint_y = y;
      } else if (x > w && y > h) {
        borderPoint_x = w;
        borderPoint_y = h;
      } else if (x > 0 && x < w && y > h) {
        borderPoint_x = x;
        borderPoint_y = h;
      } else if (x < 0 && y > h) {
        borderPoint_x = 0;
        borderPoint_y = h;
      } else if (x < 0 && y > 0 && y < h) {
        borderPoint_x = 0;
        borderPoint_y = y;
      }
      // kill all pulses of nodes that are outside the viewport
      container.getHalos().select("rect").classed("searchResultA", false);
      container.getHalos().select("circle").classed("searchResultA", false);
      container.getHalos().select("rect").classed("searchResultB", true);
      container.getHalos().select("circle").classed("searchResultB", true);
      halo.classed("hidden", false);
      // compute in pixel coordinates length of difference vector
      const borderRadius_x = borderPoint_x - x;
      const borderRadius_y = borderPoint_y - y;

      let len =
        borderRadius_x * borderRadius_x + borderRadius_y * borderRadius_y;
      len = Math.sqrt(len);

      const normedX = borderRadius_x / len;
      const normedY = borderRadius_y / len;

      len = len + 20; // add 20 px;

      // re-normalized vector
      const newVectorX = normedX * len + x;
      const newVectorY = normedY * len + y;
      // compute world coordinates of this point
      const wX = (newVectorX - graphTranslation[0]) / zoomFactor;
      const wY = (newVectorY - graphTranslation[1]) / zoomFactor;

      // compute distance in world coordinates
      const dx = wX - node.x;
      let dy = wY - node.y;
      if (highlightOfInv === true) {
        dy = wY - node.y - 20;
      }

      if (
        highlightOfInv === false &&
        node.property &&
        node.property().inverse()
      ) {
        dy = wY - node.y + 20;
      }

      let newRadius = Math.sqrt(dx * dx + dy * dy);
      halo = container.getHalos().select("circle");
      // sanity checks and setting new halo radius
      if (!nodeIsRect) {
        defaultRadius = node.actualRadius() + offset;
        if (newRadius < defaultRadius) {
          newRadius = defaultRadius;
        }
        halo.attr("r", newRadius);
      } else {
        defaultRadius = 0.5 * container.width();
        if (newRadius < defaultRadius) {
          newRadius = defaultRadius;
        }
        halo.attr("r", newRadius);
      }
    } else {
      // node is in viewport , render original;
      // reset the halo to original radius
      defaultRadius = node.actualRadius() + 15;
      if (!nodeIsRect) {
        halo.attr("r", defaultRadius);
      } else {
        // this is rectangular node render as such
        halo = container.getHalos().select("rect");
        halo.classed("hidden", false);
        //halo.classed("searchResultB", true);
        //halo.classed("searchResultA", false);
        const aCircHalo = container.getHalos().select("circle");
        aCircHalo.classed("hidden", true);

        container.getHalos().select("rect").classed("hidden", false);
        container.getHalos().select("circle").classed("hidden", true);
      }
    }
  }

  function transform(p, cx, cy) {
    // one iteration step for the locate target animation
    if (
      !p ||
      p.length < 3 ||
      !Number.isFinite(p[0]) ||
      !Number.isFinite(p[1]) ||
      !Number.isFinite(p[2]) ||
      p[2] <= 0 ||
      !Number.isFinite(cx) ||
      !Number.isFinite(cy)
    ) {
      return viewportTransformString();
    }
    const nextZoom = viewportTransform.normalizeZoom(
      renderedGraphSettings.height() / p[2],
      renderedGraphSettings.minMagnification(),
      renderedGraphSettings.maxMagnification(),
    );
    if (nextZoom === undefined) {
      return viewportTransformString();
    }
    const nextTranslation = [cx - p[0] * nextZoom, cy - p[1] * nextZoom];
    if (!updateViewportState(nextTranslation, nextZoom)) {
      return viewportTransformString();
    }
    updateHaloRadius();
    reportViewportChanged();
    return viewportTransformString();
  }

  function targetLocationZoom(target, { signal } = {}) {
    if (
      !target ||
      !Number.isFinite(target.x) ||
      !Number.isFinite(target.y) ||
      !graphContainer
    ) {
      return;
    }
    // store the original information
    const cx = 0.5 * renderedGraphSettings.width();
    const cy = 0.5 * renderedGraphSettings.height();
    const cp = getWorldPosFromScreen(cx, cy, graphTranslation, zoomFactor);
    const sP = [cp.x, cp.y, renderedGraphSettings.height() / zoomFactor];

    const zoomLevel = Math.max(
      defaultZoom + 0.5 * defaultZoom,
      defaultTargetZoom,
    );
    const eP = [target.x, target.y, renderedGraphSettings.height() / zoomLevel];
    const pos_intp = d3.interpolateZoom(sP, eP);

    let lenAnimation = pos_intp.duration;
    if (lenAnimation > 2500) {
      lenAnimation = 2500;
    }

    const transition = graphContainer
      .interrupt()
      .attr("transform", transform(sP, cx, cy))
      .transition()
      .duration(lenAnimation)
      .attrTween("transform", function () {
        return function (t) {
          return transform(pos_intp(t), cx, cy);
        };
      })
      .on("end", function () {
        graphContainer.attr("transform", viewportTransformString());
        syncZoomState();
        updateHaloRadius();
      });
    return completeViewportTransition(transition, signal);
  }

  function getWorldPosFromScreen(x, y, translate, scale) {
    const normalizedScale = viewportTransform.normalizeZoom(scale);
    const normalizedTranslation =
      viewportTransform.normalizeTranslation(translate);
    if (
      normalizedScale === undefined ||
      !normalizedTranslation ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return { x: 0, y: 0 };
    }
    return {
      x: (x - normalizedTranslation[0]) / normalizedScale,
      y: (y - normalizedTranslation[1]) / normalizedScale,
    };
  }

  graph.locateSearchResult = function (options) {
    if (pulseNodeIds && pulseNodeIds.length > 0) {
      // move the center of the viewport to this location
      if (transformAnimation === true) {
        return;
      } // << prevents incrementing the location id if we are in an animation
      const node = force.nodes()[pulseNodeIds[locationId]];
      locationId++;
      locationId = locationId % pulseNodeIds.length;
      if (node.id) {
        node.foreground();
      }
      if (node.property) {
        node.property().foreground();
      }

      return targetLocationZoom(node, options);
    }
  };

  graph.resetSearchHighlight = function () {
    // get all nodes (handle also already filtered nodes )
    pulseNodeIds = [];
    nodeArrayForPulse = [];
    highlightedElementIds = [];
    if (
      !unfilteredData ||
      !unfilteredData.nodes ||
      !unfilteredData.properties
    ) {
      return;
    }
    // clear from stored nodes
    const nodes = unfilteredData.nodes;
    const props = unfilteredData.properties;
    let j;
    for (j = 0; j < nodes.length; j++) {
      const node = nodes[j];
      if (node && node.removeHalo) {
        node.removeHalo();
      }
    }
    for (j = 0; j < props.length; j++) {
      const prop = props[j];
      if (prop && prop.removeHalo) {
        prop.removeHalo();
      }
    }
  };

  graph.updatePulseIds = function (nodeIdArray) {
    pulseNodeIds = [];
    for (let i = 0; i < nodeIdArray.length; i++) {
      const selectedId = nodeIdArray[i];
      const forceId = nodeMap[selectedId];
      if (forceId !== undefined) {
        const le_node = force.nodes()[forceId];
        if (le_node.id) {
          if (pulseNodeIds.indexOf(forceId) === -1) {
            pulseNodeIds.push(forceId);
          }
        }
        if (le_node.property) {
          if (pulseNodeIds.indexOf(forceId) === -1) {
            pulseNodeIds.push(forceId);
          }
        }
      }
    }
    locationId = 0;
  };

  graph.highLightNodes = function (nodeIdArray) {
    if (
      !nodeIdArray ||
      nodeIdArray.length === 0 ||
      !unfilteredData ||
      !unfilteredData.nodes ||
      !unfilteredData.properties
    ) {
      return; // nothing to highlight
    }
    pulseNodeIds = [];
    nodeArrayForPulse = nodeIdArray;
    highlightedElementIds = nodeIdArray;
    const missedIds = [];

    // identify the force id to highlight
    for (let i = 0; i < nodeIdArray.length; i++) {
      const selectedId = nodeIdArray[i];
      const forceId = nodeMap[selectedId];
      if (forceId !== undefined) {
        const le_node = force.nodes()[forceId];
        if (le_node.id) {
          if (pulseNodeIds.indexOf(forceId) === -1) {
            pulseNodeIds.push(forceId);
            le_node.foreground();
            le_node.drawHalo();
          }
        }
        if (le_node.property) {
          if (pulseNodeIds.indexOf(forceId) === -1) {
            pulseNodeIds.push(forceId);
          }
          const property = liveLabelsById.get(String(selectedId))?.element;
          property?.foreground();
          property?.drawHalo();
        }
      } else {
        missedIds.push(selectedId);
      }
    }
    // store the highlight on the missed nodes;
    const s_nodes = unfilteredData.nodes;
    const s_props = unfilteredData.properties;
    for (let i = 0; i < missedIds.length; i++) {
      const missedId = missedIds[i];
      // search for this in the nodes;
      for (let n = 0; n < s_nodes.length; n++) {
        const nodeId = s_nodes[n].id();
        if (nodeId === missedId) {
          s_nodes[n].drawHalo();
        }
      }
      for (let p = 0; p < s_props.length; p++) {
        const propId = s_props[p].id();
        if (propId === missedId) {
          s_props[p].drawHalo();
        }
      }
    }
    locationId = 0;
    updateHaloRadius();
  };

  graph.hideHalos = function () {
    const haloElements = d3.selectAll(".searchResultA,.searchResultB");
    haloElements.classed("hidden", true);
    return haloElements;
  };

  const updateTargetElement = function () {
    const bbox = graphContainer.node().getBoundingClientRect();

    // get the graph coordinates
    const bboxOffset = 50; // default radius of a node;
    const topLeft = getWorldPosFromScreen(
      bbox.left,
      bbox.top,
      graphTranslation,
      zoomFactor,
    );
    const botRight = getWorldPosFromScreen(
      bbox.right,
      bbox.bottom,
      graphTranslation,
      zoomFactor,
    );

    let w = renderedGraphSettings.width();
    w -= occludedLeftWidthPx;
    const h = renderedGraphSettings.height();
    topLeft.x += bboxOffset;
    topLeft.y -= bboxOffset;
    botRight.x -= bboxOffset;
    botRight.y += bboxOffset;

    const g_w = botRight.x - topLeft.x;
    const g_h = botRight.y - topLeft.y;

    // endpoint position calculations
    const posX = 0.5 * (topLeft.x + botRight.x);
    const posY = 0.5 * (topLeft.y + botRight.y);
    let cx = 0.5 * w;
    const cy = 0.5 * h;

    cx += occludedLeftWidthPx;
    const cp = getWorldPosFromScreen(cx, cy, graphTranslation, zoomFactor);

    // zoom factor calculations and fail safes;
    let newZoomFactor; // fail save if graph and window are squares
    //get the smaller one
    const a = w / g_w;
    const b = h / g_h;
    if (a < b) {
      newZoomFactor = a;
    } else {
      newZoomFactor = b;
    }

    // fail saves
    if (newZoomFactor > zoom.scaleExtent()[1]) {
      newZoomFactor = zoom.scaleExtent()[1];
    }
    if (newZoomFactor < zoom.scaleExtent()[0]) {
      newZoomFactor = zoom.scaleExtent()[0];
    }

    // apply Zooming
    const sP = [cp.x, cp.y, h / zoomFactor];
    const eP = [posX, posY, h / newZoomFactor];

    const pos_intp = d3.interpolateZoom(sP, eP);
    return [pos_intp, cx, cy];
  };

  graph.zoomAndCenterGraph = function (
    dynamic,
    { signal, animate = true } = {},
  ) {
    signal?.throwIfAborted();
    if (!graphContainer || !graphContainer.node()) {
      return;
    }
    // we need to kill the halo to determine the bounding box;
    const halos = graph.hideHalos();
    const bbox = graphContainer.node().getBoundingClientRect();
    halos.classed("hidden", false);

    // get the graph coordinates
    // Preserve the interactive framing convention. The first complete drawing
    // instead fits the actual bounds, without subtracting its outer glyphs.
    const bboxOffset = animate ? 50 : 0;
    const topLeft = getWorldPosFromScreen(
      bbox.left,
      bbox.top,
      graphTranslation,
      zoomFactor,
    );
    const botRight = getWorldPosFromScreen(
      bbox.right,
      bbox.bottom,
      graphTranslation,
      zoomFactor,
    );

    let w = renderedGraphSettings.width();
    w -= occludedLeftWidthPx;
    const h = renderedGraphSettings.height();
    topLeft.x += bboxOffset;
    topLeft.y -= bboxOffset;
    botRight.x -= bboxOffset;
    botRight.y += bboxOffset;

    const g_w = botRight.x - topLeft.x;
    const g_h = botRight.y - topLeft.y;
    if (
      !Number.isFinite(g_w) ||
      !Number.isFinite(g_h) ||
      g_w <= 0 ||
      g_h <= 0 ||
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      w <= 0 ||
      h <= 0
    ) {
      return;
    }

    // endpoint position calculations
    const posX = 0.5 * (topLeft.x + botRight.x);
    const posY = 0.5 * (topLeft.y + botRight.y);
    let cx = 0.5 * w;
    const cy = 0.5 * h;

    cx += occludedLeftWidthPx;
    const cp = getWorldPosFromScreen(cx, cy, graphTranslation, zoomFactor);

    // zoom factor calculations and fail safes;
    let newZoomFactor; // fail save if graph and window are squares
    //get the smaller one
    const a = w / g_w;
    const b = h / g_h;
    if (a < b) {
      newZoomFactor = a;
    } else {
      newZoomFactor = b;
    }

    // fail saves
    if (newZoomFactor > zoom.scaleExtent()[1]) {
      newZoomFactor = zoom.scaleExtent()[1];
    }
    if (newZoomFactor < zoom.scaleExtent()[0]) {
      newZoomFactor = zoom.scaleExtent()[0];
    }

    if (!animate) {
      return graph.setViewportTransform(newZoomFactor, [
        cx - posX * newZoomFactor,
        cy - posY * newZoomFactor,
      ]);
    }

    // apply Zooming
    const sP = [cp.x, cp.y, h / zoomFactor];
    const eP = [posX, posY, h / newZoomFactor];

    const pos_intp = d3.interpolateZoom(sP, eP);
    let lenAnimation = pos_intp.duration;
    if (lenAnimation > 2500) {
      lenAnimation = 2500;
    }
    const transition = graphContainer
      .interrupt()
      .attr("transform", transform(sP, cx, cy))
      .transition()
      .duration(lenAnimation)
      .attrTween("transform", function () {
        return function (t) {
          if (dynamic) {
            const param = updateTargetElement();
            const nV = param[0](t);
            return transform(nV, cx, cy);
          }
          return transform(pos_intp(t), cx, cy);
        };
      })
      .on("end", function () {
        if (dynamic) {
          return;
        }

        graphContainer.attr("transform", viewportTransformString());
        syncZoomState();
        reportViewportChanged();
      });
    return completeViewportTransition(transition, signal);
  };

  graph.isADraggerActive = function () {
    if (
      classDragger.mouseButtonPressed === true ||
      domainDragger.mouseButtonPressed === true ||
      rangeDragger.mouseButtonPressed === true
    ) {
      return true;
    }
    return false;
  };

  /** --------------------------------------------------------- **/
  /** -- VOWL EDITOR  create/ edit /delete functions --         **/
  /** --------------------------------------------------------- **/

  graph.removeEditElements = function () {
    // just added to be called form outside
    removeEditElements();
  };

  function removeEditElements() {
    rangeDragger.hideDragger(true);
    domainDragger.hideDragger(true);
    shadowClone.hideClone(true);

    classDragger.hideDragger(true);
    if (addDataPropertyGroupElement) {
      addDataPropertyGroupElement.classed("hidden", true);
    }
    if (deleteGroupElement) {
      deleteGroupElement.classed("hidden", true);
    }

    if (hoveredNodeElement) {
      if (hoveredNodeElement.pinned() === false) {
        hoveredNodeElement.locked(graph.paused());
        hoveredNodeElement.frozen(graph.paused());
      }
    }
    if (hoveredPropertyElement) {
      if (hoveredPropertyElement.pinned() === false) {
        hoveredPropertyElement.locked(graph.paused());
        hoveredPropertyElement.frozen(graph.paused());
      }
    }
  }

  function retireEditorOwnership() {
    clearTimeout(delayedHider);
    for (const dragger of draggerObjectsArray) {
      dragger.parent = undefined;
      dragger.mouseButtonPressed = false;
    }
    draggingStarted = false;
    ignoreOtherHoverEvents = false;
  }

  graph.editorMode = function (val) {
    if (!arguments.length) {
      return editMode;
    }

    editMode = Boolean(val);
    panCache?.invalidate();
    if (editMode) {
      selectedOccurrenceExpansion?.collapse();
    }
    renderedGraphEventPort.publishEditorModeChange(editMode);
    ontologyEditingState.setEditorModeForDefaultObject(editMode);
    if (editMode === false) {
      seenEditorHint = false;
      if (!canonicalElements) {
        renderedGraphSettings.compactNotationModule().enabled(false);
        renderedGraphSettings.literalFilter().enabled(false);
        graph.executeCompactNotationModule();
        graph.executeEmptyLiteralFilter();
      }
      graph.lazyRefresh();
    }

    const svgGraph = d3.selectAll(".vowlGraph");

    if (editMode === true) {
      svgGraph.on("dblclick.zoom", graph.modified_dblClickFunction);
    } else {
      svgGraph.on("dblclick.zoom", originalD3_dblClickFunction);
      // hide hovered edit elements
      removeEditElements();
    }
  };

  function createLowerCasePrototypeMap(prototypeMap) {
    return new Map(
      Array.from(prototypeMap.values()).map(function (Prototype) {
        return [new Prototype().type().toLowerCase(), Prototype];
      }),
    );
  }

  function createNewNodeAtPosition(pos) {
    const typeToCreate = ontologyEditingState.defaultClass();
    if (canonicalElements) {
      return renderedGraphEventPort.publishSemanticCreation?.({
        type: typeToCreate,
        position: { x: pos.x, y: pos.y },
      });
    }
    const prototype = NodePrototypeMap.get(typeToCreate.toLowerCase());
    const aNode = new prototype(graph);
    let autoEditElement = false;
    if (typeToCreate === "owl:Thing") {
      aNode.label("Thing");
    } else {
      aNode.label("NewClass");
      autoEditElement = true;
    }
    aNode.x = pos.x;
    aNode.y = pos.y;
    aNode.px = aNode.x;
    aNode.py = aNode.y;
    aNode.id(nextCanvasRecordId("Class"));
    // aNode.paused(true);

    aNode.baseIri(ontologyEditingState.baseIri());
    aNode.iri(aNode.baseIri() + aNode.id());
    publishCreatedElements(
      [{ element: aNode, collection: "class", pos: [pos.x, pos.y] }],
      aNode.id(),
      autoEditElement,
    );
  }

  function publishCreatedElements(elements, selectedId, editLabel) {
    const records = elements.map(({ element, collection, pos }) => ({
      collection,
      id: String(element.id()),
      type: element.type(),
      label: element.labelForCurrentLanguage(),
      iri: element.iri(),
      baseIri: element.baseIri(),
      pos,
      ...(collection === "property"
        ? {
            domain: String(element.domain().id()),
            range: String(element.range().id()),
          }
        : {}),
    }));
    const selected = records.find((record) => record.id === selectedId);
    renderedGraphEventPort.publishRecordCreation({
      records,
      selectedRecord: selected
        ? { collection: selected.collection, recordId: selected.id }
        : null,
      editLabel,
    });
  }

  function nextCanvasRecordId(prefix, isProperty = false) {
    const ids = new Set(
      [
        ...(unfilteredData.nodes ?? []),
        ...(unfilteredData.properties ?? []),
      ].map((element) => String(element.id())),
    );
    let id;
    do {
      id = prefix + (isProperty ? eP++ : eN++);
    } while (ids.has(id));
    return id;
  }

  graph.requestPropertyEndpointEdit = function (
    property,
    endpoint,
    node,
    labelPosition,
  ) {
    if (!canEditCurrentElements(property, node)) {
      return false;
    }
    renderedGraphEventPort.publishRecordEndpointEdit(
      String(property.id()),
      endpoint,
      String(node.id()),
      labelPosition,
    );
  };

  function canEditCurrentElements(...elements) {
    return (
      hasActiveRenderInteractions &&
      editMode &&
      elements.every(
        (element) =>
          unfilteredData.nodes.includes(element) ||
          unfilteredData.properties.includes(element),
      )
    );
  }

  graph.getTargetNode = function (position) {
    const dx = position[0];
    const dy = position[1];
    let tN = null;
    let minDist = 1000000000000;
    // This is a bit OVERKILL for the computation of one node >> TODO: KD-TREE SEARCH
    unfilteredData.nodes.forEach(function (el) {
      const cDist = Math.sqrt(
        (el.x - dx) * (el.x - dx) + (el.y - dy) * (el.y - dy),
      );
      if (cDist < minDist) {
        minDist = cDist;
        tN = el;
      }
    });
    if (hoveredNodeElement) {
      const offsetDist = hoveredNodeElement.actualRadius() + 30;
      if (minDist > offsetDist) {
        return null;
      }
      if (tN.renderType() === "rect") {
        return null;
      }
      if (
        tN === hoveredNodeElement &&
        minDist <= hoveredNodeElement.actualRadius()
      ) {
        return tN;
      } else if (
        tN === hoveredNodeElement &&
        minDist > hoveredNodeElement.actualRadius()
      ) {
        return null;
      }
      return tN;
    } else {
      if (minDist > tN.actualRadius() + 30) {
        return null;
      } else {
        return tN;
      }
    }
  };

  graph.genericPropertySanityCheck = function (
    domain,
    range,
    typeString,
    header,
    action,
  ) {
    if (domain === range && typeString === "rdfs:subClassOf") {
      renderedGraphEventPort.publishRenderWarning(
        "SUBCLASS_LOOP_REJECTED",
        "rdfs:subClassOf can not be created as loops (domain == range)",
      );
      return false;
    }
    if (domain === range && typeString === "owl:disjointWith") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:disjointWith  can not be created as loops (domain == range)",
      );
      return false;
    }
    // allProps[i].type()==="owl:allValuesFrom"  ||
    // allProps[i].type()==="owl:someValuesFrom"
    if (domain.type() === "owl:Thing" && typeString === "owl:allValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:allValuesFrom can not originate from owl:Thing",
      );
      return false;
    }
    if (domain.type() === "owl:Thing" && typeString === "owl:someValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:someValuesFrom can not originate from owl:Thing",
      );
      return false;
    }

    if (range.type() === "owl:Thing" && typeString === "owl:allValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:allValuesFrom can not be connected to owl:Thing",
      );
      return false;
    }
    if (range.type() === "owl:Thing" && typeString === "owl:someValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:someValuesFrom can not be connected to owl:Thing",
      );
      return false;
    }

    return true; // we can Change the domain or range
  };

  graph.propertyCheckExistenceChecker = function (property, domain, range) {
    const allProps = unfilteredData.properties;
    let i;
    if (
      property.type() === "rdfs:subClassOf" ||
      property.type() === "owl:disjointWith"
    ) {
      for (i = 0; i < allProps.length; i++) {
        if (allProps[i] === property) {
          continue;
        }
        if (
          allProps[i].domain() === domain &&
          allProps[i].range() === range &&
          allProps[i].type() === property.type()
        ) {
          renderedGraphEventPort.publishRenderWarning(
            "GRAPH_EDIT_REJECTED",
            "This triple already exist!",
          );
          return false;
        }
        if (
          allProps[i].domain() === range &&
          allProps[i].range() === domain &&
          allProps[i].type() === property.type()
        ) {
          renderedGraphEventPort.publishRenderWarning(
            "GRAPH_EDIT_REJECTED",
            "Inverse assignment already exist! ",
          );
          return false;
        }
      }
      return true;
    }
    return true;
  };

  // graph.checkForTripleDuplicate=function(property){
  //     var domain=property.domain();
  //     var range=property.range();
  //     console.log("checking for duplicates");
  //     var b1= domain.isPropertyAssignedToThisElement(property);
  //     var b2= range.isPropertyAssignedToThisElement(property);
  //
  //     console.log("test domain results in "+ b1);
  //     console.log("test range results in "+ b1);
  //
  //     if (b1  && b2 ){
  //         renderedGraphEventPort.publishRenderWarning(
  //             "GRAPH_EDIT_REJECTED",
  //             "This triple already exist!",
  //         );
  //         return false;
  //     }
  //     return true;
  // };

  graph.sanityCheckProperty = function (domain, range, typeString) {
    // check for duplicate triple in the element;

    if (
      typeString === "owl:objectProperty" &&
      renderedGraphSettings.objectPropertyFilter().enabled() === true
    ) {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "Object properties are filtered out in the visualization!",
      );
      return false;
    }

    if (
      typeString === "owl:disjointWith" &&
      renderedGraphSettings.disjointPropertyFilter().enabled() === true
    ) {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:disjointWith properties are filtered out in the visualization!",
      );
      return false;
    }

    if (domain === range && typeString === "rdfs:subClassOf") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "rdfs:subClassOf can not be created as loops (domain == range)",
      );
      return false;
    }
    if (domain === range && typeString === "owl:disjointWith") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:disjointWith  can not be created as loops (domain == range)",
      );
      return false;
    }

    if (domain.type() === "owl:Thing" && typeString === "owl:someValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:someValuesFrom can not originate from owl:Thing",
      );
      return false;
    }
    if (domain.type() === "owl:Thing" && typeString === "owl:allValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:allValuesFrom can not originate from owl:Thing",
      );
      return false;
    }

    if (range.type() === "owl:Thing" && typeString === "owl:allValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:allValuesFrom can not be connected to owl:Thing",
      );
      return false;
    }
    if (range.type() === "owl:Thing" && typeString === "owl:someValuesFrom") {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "owl:someValuesFrom can not be connected to owl:Thing",
      );
      return false;
    }
    return true; // we can create a property
  };

  function createNewObjectProperty(domain, range, draggerEndposition) {
    if (!canEditCurrentElements(domain, range)) {
      return false;
    }
    // check type of the property that we want to create;

    const defaultPropertyName = ontologyEditingState.defaultProperty();
    if (canonicalElements) {
      return renderedGraphEventPort.publishSemanticCreation?.({
        type: defaultPropertyName,
        from: String(domain.id()),
        to: String(range.id()),
        position:
          domain === range
            ? { x: draggerEndposition[0], y: draggerEndposition[1] }
            : { x: (domain.x + range.x) / 2, y: (domain.y + range.y) / 2 },
      });
    }

    // check if we are allow to create that property
    if (
      graph.sanityCheckProperty(domain, range, defaultPropertyName) === false
    ) {
      return false;
    }

    const propPrototype = PropertyPrototypeMap.get(
      defaultPropertyName.toLowerCase(),
    );
    const aProp = new propPrototype(graph);
    aProp.id(nextCanvasRecordId("objectProperty", true));
    aProp.domain(domain);
    aProp.range(range);
    aProp.label("newObjectProperty");
    aProp.baseIri(ontologyEditingState.baseIri());
    aProp.iri(aProp.baseIri() + aProp.id());

    // check for duplicate;
    if (graph.propertyCheckExistenceChecker(aProp, domain, range) === false) {
      // delete aProp;
      // hope for garbage collection here -.-
      return false;
    }

    let autoEditElement = false;

    if (defaultPropertyName === "owl:objectProperty") {
      autoEditElement = true;
    }
    let pX = 0.49 * (domain.x + range.x);
    let pY = 0.49 * (domain.y + range.y);

    if (domain === range) {
      // we use the dragger endposition to determine an angle to put the loop there;
      const dirD_x = draggerEndposition[0] - domain.x;
      const dirD_y = draggerEndposition[1] - domain.y;

      // normalize;
      const len = Math.sqrt(dirD_x * dirD_x + dirD_y * dirD_y);
      // it should be very hard to set the position on the same sport but why not handling this
      let nx = dirD_x / len;
      let ny = dirD_y / len;
      // is Nan in javascript like in c len==len returns false when it is not a number?
      if (isNaN(len)) {
        nx = 0;
        ny = -1;
      }

      // get domain actual raidus
      const offset = 2 * domain.actualRadius() + 50;
      pX = domain.x + offset * nx;
      pY = domain.y + offset * ny;
    }

    publishCreatedElements(
      [{ element: aProp, collection: "property", pos: [pX, pY] }],
      aProp.id(),
      autoEditElement,
    );
  }

  graph.createDataTypeProperty = function (node) {
    if (!canEditCurrentElements(node)) {
      return;
    }
    if (canonicalElements) {
      return renderedGraphEventPort.publishSemanticCreation?.({
        type: "owl:datatypeProperty",
        from: String(node.id()),
        datatype: ontologyEditingState.defaultDatatype(),
        position: {
          x: node.x - node.actualRadius() / 2 - 50,
          y: node.y + node.actualRadius() / 2 + 50,
        },
      });
    }
    // random postion issues;
    // tells user when element is filtered out
    if (renderedGraphSettings.datatypeFilter().enabled() === true) {
      renderedGraphEventPort.publishRenderWarning(
        "GRAPH_EDIT_REJECTED",
        "Datatype properties are filtered out in the visualization!",
      );
      return;
    }

    let aNode, prototype;

    // create a default datatype Node >> HERE LITERAL;
    const defaultDatatypeName = ontologyEditingState.defaultDatatype();
    if (defaultDatatypeName === "rdfs:Literal") {
      prototype = NodePrototypeMap.get("rdfs:literal");
      aNode = new prototype(graph);
      aNode.label("Literal");
      aNode.iri(namespaces.rdfs + "Literal");
      aNode.baseIri(namespaces.rdfs);
    } else {
      prototype = NodePrototypeMap.get("rdfs:datatype");
      aNode = new prototype(graph);
      let identifier;
      if (defaultDatatypeName === "undefined") {
        identifier = "undefined";

        aNode.label(identifier);
        // TODO : HANDLER FOR UNDEFINED DATATYPES!!<<<>>>>>>>>>>>..
        aNode.iri("http://www.undefinedDatatype.org/#" + identifier);
        aNode.baseIri("http://www.undefinedDatatype.org/#");
        aNode.dType(defaultDatatypeName);
      } else {
        identifier = defaultDatatypeName.split(":")[1];
        aNode.label(identifier);
        aNode.dType(defaultDatatypeName);
        aNode.iri(namespaces.xsd + identifier);
        aNode.baseIri(namespaces.xsd);
      }
    }

    const nX = node.x - node.actualRadius() - 100;
    const nY = node.y + node.actualRadius() + 100;

    aNode.x = nX;
    aNode.y = nY;
    aNode.px = aNode.x;
    aNode.py = aNode.y;
    aNode.id(nextCanvasRecordId("NodeId"));
    // add also the datatype Property to it
    const propPrototype = PropertyPrototypeMap.get("owl:datatypeproperty");
    const aProp = new propPrototype(graph);
    aProp.id(nextCanvasRecordId("datatypeProperty", true));

    // create the connection
    aProp.domain(node);
    aProp.range(aNode);
    aProp.label("newDatatypeProperty");

    // TODO: change its base IRI to proper value
    const ontoIri = ontologyEditingState.baseIri();
    aProp.baseIri(ontoIri);
    aProp.iri(ontoIri + aProp.id());
    publishCreatedElements(
      [
        { element: aNode, collection: "class", pos: [nX, nY] },
        {
          element: aProp,
          collection: "property",
          pos: [0.49 * (node.x + nX), 0.49 * (node.y + nY)],
        },
      ],
      null,
      false,
    );
  };

  graph.removeNodeViaEditor = function (node) {
    if (!canEditCurrentElements(node)) {
      return;
    }
    renderedGraphEventPort.publishRecordDeletion(String(node.id()));
  };

  graph.removePropertyViaEditor = function (property) {
    if (!canEditCurrentElements(property)) {
      return;
    }
    renderedGraphEventPort.publishRecordDeletion(String(property.id()));
  };

  graph.executeColorExternalsModule = function () {
    if (unfilteredData) {
      renderedGraphSettings
        .colorExternalsModule()
        .filter(unfilteredData.nodes, unfilteredData.properties);
    }
  };

  graph.executeCompactNotationModule = function () {
    if (unfilteredData) {
      renderedGraphSettings
        .compactNotationModule()
        .filter(unfilteredData.nodes, unfilteredData.properties);
    }
  };

  graph.executeNodeScalingModule = function () {
    if (unfilteredData) {
      renderedGraphSettings
        .nodeScalingModule()
        .filter(unfilteredData.nodes, unfilteredData.properties);
    }
  };
  graph.executeEmptyLiteralFilter = function () {
    if (unfilteredData && unfilteredData.nodes.length > 1) {
      renderedGraphSettings
        .literalFilter()
        .filter(unfilteredData.nodes, unfilteredData.properties);
      unfilteredData.nodes = renderedGraphSettings
        .literalFilter()
        .filteredNodes();
      unfilteredData.properties = renderedGraphSettings
        .literalFilter()
        .filteredProperties();
    }
  };

  /** --------------------------------------------------------- **/
  /** -- animation functions for the nodes --                   **/
  /** --------------------------------------------------------- **/

  graph.animateDynamicLabelWidth = async function ({ signal } = {}) {
    signal?.throwIfAborted();
    const wantedWidth = renderedGraphSettings.dynamicLabelWidth();
    const animationRoot = graphContainer;
    const interrupt = () => animationRoot?.selectAll("*").interrupt();
    signal?.addEventListener("abort", interrupt, { once: true });
    const animations = [];
    try {
      let i;
      for (i = 0; i < classNodes.length; i++) {
        const nodeElement = classNodes[i];
        if (elementTools.isDatatype(nodeElement)) {
          animations.push(nodeElement.animateDynamicLabelWidth(wantedWidth));
        }
      }
      for (i = 0; i < properties.length; i++) {
        animations.push(properties[i].animateDynamicLabelWidth(wantedWidth));
      }
      const outcomes = await Promise.all(animations);
      return !signal?.aborted && outcomes.every((outcome) => outcome !== false);
    } finally {
      signal?.removeEventListener("abort", interrupt);
    }
  };

  /** --------------------------------------------------------- **/
  /** -- Touch behaviour functions --                   **/
  /** --------------------------------------------------------- **/

  graph.isTouchDevice = function () {
    return touchDevice;
  };

  graph.modified_dblClickFunction = function (event) {
    if (!isCurrentCanvasCreationEvent(event)) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    // get position where we want to add the node;
    const grPos = getClickedScreenCoords(
      event.clientX,
      event.clientY,
      graph.translation(),
      graph.scaleFactor(),
    );
    createNewNodeAtPosition(grPos);
  };

  function doubletap(event) {
    const touch_time = event ? event.timeStamp : 0;
    let numTouchers = 1;
    if (event && event.touches && event.touches.length) {
      numTouchers = event.touches.length;
    }

    if (
      last_element_tap_time > 0 &&
      touch_time - last_element_tap_time < 300 &&
      numTouchers === 1
    ) {
      if (event.stopPropagation) {
        event.stopPropagation();
      }
      if (editMode === true) {
        if (event.preventDefault) {
          event.preventDefault();
        }
        last_element_tap_time = 0;
        return true;
      }
    }
    last_element_tap_time = touch_time;
    return false;
  }

  function touchzoomed(event, d) {
    forceNotZooming = true;

    const touch_time = event ? event.timeStamp : 0;
    const numTouches = event && event.touches ? event.touches.length : 0;
    if (
      last_canvas_touch_time > 0 &&
      touch_time - last_canvas_touch_time < 300 &&
      numTouches === 1
    ) {
      if (event.stopPropagation) {
        event.stopPropagation();
      }

      if (editMode === true) {
        if (event.preventDefault) {
          event.preventDefault();
        }
        syncZoomState();
        graph.modified_dblTouchFunction(event);
      } else {
        forceNotZooming = false;
        if (originalD3_touchZoomFunction) {
          originalD3_touchZoomFunction.call(this, event, d);
        }
      }
      last_canvas_touch_time = 0;
      return;
    }
    forceNotZooming = false;
    last_canvas_touch_time = touch_time;
    if (originalD3_touchZoomFunction) {
      originalD3_touchZoomFunction.call(this, event, d);
    }
  }

  graph.modified_dblTouchFunction = function (event) {
    if (!isCurrentCanvasCreationEvent(event)) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    let xy;
    if (editMode === true) {
      xy = d3.pointers(event, d3.selectAll(".vowlGraph").node());
    }
    const grPos = getClickedScreenCoords(
      xy[0][0],
      xy[0][1],
      graph.translation(),
      graph.scaleFactor(),
    );
    createNewNodeAtPosition(grPos);
  };

  function isCurrentCanvasCreationEvent(event) {
    const svgRoot = graphContainer?.node()?.parentNode;
    return (
      hasActiveRenderInteractions &&
      editMode &&
      svgRoot &&
      (event.currentTarget === svgRoot ||
        event.target === svgRoot ||
        svgRoot.contains(event.target))
    );
  }

  /** --------------------------------------------------------- **/
  /** -- Hover and Selection functions, adding edit elements --  **/
  /** --------------------------------------------------------- **/

  graph.ignoreOtherHoverEvents = function (val) {
    if (!arguments.length) {
      return ignoreOtherHoverEvents;
    } else {
      ignoreOtherHoverEvents = val;
    }
  };

  function clearAllHover() {
    d3.selectAll(
      ".hovered, .hoveredForEditing, .indirect-highlighting, .classDraggerNodeHovered, .hovered-MathSymbol",
    )
      .classed("hovered", false)
      .classed("hoveredForEditing", false)
      .classed("indirect-highlighting", false)
      .classed("classDraggerNodeHovered", false)
      .classed("hovered-MathSymbol", false);

    if (hoveredNodeElement) {
      if (typeof hoveredNodeElement.setHoverHighlighting === "function") {
        hoveredNodeElement.setHoverHighlighting(false);
      }
      if (typeof hoveredNodeElement.mouseEntered === "function") {
        hoveredNodeElement.mouseEntered(false);
      }
      hoveredNodeElement = undefined;
    }
    if (hoveredPropertyElement) {
      if (typeof hoveredPropertyElement.setHighlighting === "function") {
        hoveredPropertyElement.setHighlighting(false);
      }
      if (typeof hoveredPropertyElement.mouseEntered === "function") {
        hoveredPropertyElement.mouseEntered(false);
      }
      hoveredPropertyElement = undefined;
    }
  }

  function delayedHiddingHoverElements(tbh) {
    if (tbh === true) {
      return;
    }
    if (hoveredNodeElement) {
      if (hoveredNodeElement.editingTextElement === true) {
        return;
      }
      delayedHider = setTimeout(function () {
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);
        classDragger.hideDragger(true);
        if (
          hoveredNodeElement &&
          hoveredNodeElement.pinned() === false &&
          graph.paused() === false &&
          hoveredNodeElement.editingTextElement === false
        ) {
          hoveredNodeElement.frozen(false);
          hoveredNodeElement.locked(false);
        }
      }, 1000);
    }
    if (hoveredPropertyElement) {
      if (hoveredPropertyElement.editingTextElement === true) {
        return;
      }
      delayedHider = setTimeout(function () {
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);
        classDragger.hideDragger(true);
        rangeDragger.hideDragger(true);
        domainDragger.hideDragger(true);
        shadowClone.hideClone(true);
        if (
          hoveredPropertyElement &&
          hoveredPropertyElement.focused() === true &&
          renderedGraphSettings.drawPropertyDraggerOnHover() === true
        ) {
          hoveredPropertyElement.labelObject().increasedLoopAngle = false;
          // lazy update
          recalculatePositions();
        }

        if (
          hoveredPropertyElement &&
          hoveredPropertyElement.pinned() === false &&
          graph.paused() === false &&
          hoveredPropertyElement.editingTextElement === false
        ) {
          hoveredPropertyElement.frozen(false);
          hoveredPropertyElement.locked(false);
        }
      }, 1000);
    }
  }

  function editElementHoverOnHidden() {
    classDragger.nodeElement.classed("classDraggerNodeHovered", true);
    classDragger.nodeElement.classed("classDraggerNode", false);
    editElementHoverOn();
  }

  function editElementHoverOutHidden() {
    classDragger.nodeElement.classed("classDraggerNodeHovered", false);
    classDragger.nodeElement.classed("classDraggerNode", true);
    editElementHoverOut();
  }

  function editElementHoverOn(touch) {
    if (touch === true) {
      return;
    }
    clearTimeout(delayedHider); // ignore touch behaviour
  }

  graph.killDelayedTimer = function () {
    clearTimeout(delayedHider);
  };

  function editElementHoverOut(tbh) {
    if (hoveredNodeElement) {
      if (
        graph.ignoreOtherHoverEvents() === true ||
        tbh === true ||
        hoveredNodeElement.editingTextElement === true
      ) {
        return;
      }
      delayedHider = setTimeout(function () {
        if (graph.isADraggerActive() === true) {
          return;
        }
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);
        classDragger.hideDragger(true);
        if (
          hoveredNodeElement &&
          hoveredNodeElement.pinned() === false &&
          graph.paused() === false
        ) {
          hoveredNodeElement.frozen(false);
          hoveredNodeElement.locked(false);
        }
      }, 1000);
    }
    if (hoveredPropertyElement) {
      if (
        graph.ignoreOtherHoverEvents() === true ||
        tbh === true ||
        hoveredPropertyElement.editingTextElement === true
      ) {
        return;
      }
      delayedHider = setTimeout(function () {
        if (graph.isADraggerActive() === true) {
          return;
        }
        deleteGroupElement.classed("hidden", true);
        addDataPropertyGroupElement.classed("hidden", true);
        classDragger.hideDragger(true);
        if (
          hoveredPropertyElement &&
          hoveredPropertyElement.pinned() === false &&
          graph.paused() === false
        ) {
          hoveredPropertyElement.frozen(false);
          hoveredPropertyElement.locked(false);
        }
      }, 1000);
    }
  }

  graph.activateHoverElementsForProperties = function (
    val,
    property,
    inversed,
    touchBehaviour,
  ) {
    if (editMode === false) {
      return;
    } // nothing to do;

    if (touchBehaviour === undefined) {
      touchBehaviour = false;
    }

    if (val === true) {
      clearTimeout(delayedHider);
      if (hoveredPropertyElement && hoveredPropertyElement !== property) {
        if (
          hoveredPropertyElement.domain() === hoveredPropertyElement.range()
        ) {
          hoveredPropertyElement.labelObject().increasedLoopAngle = false;
          recalculatePositions();
        }
        if (typeof hoveredPropertyElement.setHighlighting === "function") {
          hoveredPropertyElement.setHighlighting(false);
        }
        if (typeof hoveredPropertyElement.mouseEntered === "function") {
          hoveredPropertyElement.mouseEntered(false);
        }
      }

      hoveredPropertyElement = property;
      if (renderedGraphSettings.drawPropertyDraggerOnHover() === true) {
        if (property.type() !== "owl:DatatypeProperty") {
          if (property.domain() === property.range()) {
            property.labelObject().increasedLoopAngle = true;
            recalculatePositions();
          }
          shadowClone.setParentProperty(property, inversed);
          shadowClone.hideClone(true);
          rangeDragger.setParentProperty(property, inversed);
          rangeDragger.hideDragger(false);
          rangeDragger.addMouseEvents();
          domainDragger.setParentProperty(property, inversed);
          domainDragger.hideDragger(false);
          domainDragger.addMouseEvents();
        } else if (property.type() === "owl:DatatypeProperty") {
          shadowClone.setParentProperty(property, inversed);
          shadowClone.hideClone(true);
          rangeDragger.setParentProperty(property, inversed);
          rangeDragger.hideDragger(true);
          rangeDragger.addMouseEvents();
          domainDragger.setParentProperty(property, inversed);
          domainDragger.hideDragger(false);
          domainDragger.addMouseEvents();
        }
      } else {
        // hide when we dont want that option
        if (renderedGraphSettings.drawPropertyDraggerOnHover() === true) {
          rangeDragger.hideDragger(true);
          domainDragger.hideDragger(true);
          shadowClone.hideClone(true);
          if (property.domain() === property.range()) {
            property.labelObject().increasedLoopAngle = false;
            recalculatePositions();
          }
        }
      }

      if (hoveredNodeElement) {
        if (
          hoveredNodeElement &&
          hoveredNodeElement.pinned() === false &&
          graph.paused() === false
        ) {
          hoveredNodeElement.frozen(false);
          hoveredNodeElement.locked(false);
        }
      }
      hoveredNodeElement = undefined;
      deleteGroupElement.classed("hidden", false);
      setDeleteHoverElementPositionProperty(property, inversed);
      deleteGroupElement.selectAll("*").on("click", function (event) {
        if (touchBehaviour && property.focused() === false) {
          renderedGraphSettings.focuserModule().handle(null, property);
          return;
        }
        graph.removePropertyViaEditor(property);
        event.stopPropagation();
      });
      classDragger.hideDragger(true);
      addDataPropertyGroupElement.classed("hidden", true);
    } else {
      delayedHiddingHoverElements();
    }
  };

  graph.updateDraggerElements = function () {
    // set opacity style for all elements

    rangeDragger.draggerObject.classed(
      "superOpacityElement",
      !renderedGraphSettings.showDraggerObject(),
    );
    domainDragger.draggerObject.classed(
      "superOpacityElement",
      !renderedGraphSettings.showDraggerObject(),
    );
    classDragger.draggerObject.classed(
      "superOpacityElement",
      !renderedGraphSettings.showDraggerObject(),
    );

    nodeContainer
      .selectAll(".superHiddenElement")
      .classed(
        "superOpacityElement",
        !renderedGraphSettings.showDraggerObject(),
      );
    labelContainer
      .selectAll(".superHiddenElement")
      .classed(
        "superOpacityElement",
        !renderedGraphSettings.showDraggerObject(),
      );

    deleteGroupElement
      .selectAll(".superHiddenElement")
      .classed(
        "superOpacityElement",
        !renderedGraphSettings.showDraggerObject(),
      );
    addDataPropertyGroupElement
      .selectAll(".superHiddenElement")
      .classed(
        "superOpacityElement",
        !renderedGraphSettings.showDraggerObject(),
      );
  };

  function setAddDataPropertyHoverElementPosition(node) {
    if (node.renderType() === "round") {
      const scale = 0.5 * Math.sqrt(2.0);
      const oX = scale * node.actualRadius();
      const oY = scale * node.actualRadius();
      const delX = node.x - oX;
      const delY = node.y + oY;
      addDataPropertyGroupElement.attr(
        "transform",
        "translate(" + delX + "," + delY + ")",
      );
    }
  }

  function setDeleteHoverElementPosition(node) {
    let delX;
    let delY;
    if (node.renderType() === "round") {
      const scale = 0.5 * Math.sqrt(2.0);
      const oX = scale * node.actualRadius();
      const oY = scale * node.actualRadius();
      delX = node.x + oX;
      delY = node.y - oY;
    } else {
      delX = node.x + 0.5 * node.width() + 6;
      delY = node.y - 0.5 * node.height() - 6;
    }
    deleteGroupElement.attr(
      "transform",
      "translate(" + delX + "," + delY + ")",
    );
  }

  function setDeleteHoverElementPositionProperty(property, inversed) {
    if (property && property.labelElement()) {
      const pos = [property.labelObject().x, property.labelObject().y];
      const widthElement = parseFloat(property.getShapeElement().attr("width"));
      const heightElement = parseFloat(
        property.getShapeElement().attr("height"),
      );
      const delX = pos[0] + 0.5 * widthElement + 6;
      let delY = pos[1] - 0.5 * heightElement - 6;
      // this is the lower element
      if (property.labelElement().attr("transform") === "translate(0,15)") {
        delY += 15;
      }
      // this is upper element
      if (property.labelElement().attr("transform") === "translate(0,-15)") {
        delY -= 15;
      }
      deleteGroupElement.attr(
        "transform",
        "translate(" + delX + "," + delY + ")",
      );
    } else {
      deleteGroupElement.classed("hidden", true); // hide when there is no property
    }
  }

  graph.activateHoverElements = function (val, node, touchBehaviour) {
    if (editMode === false) {
      return; // nothing to do;
    }
    if (touchBehaviour === undefined) {
      touchBehaviour = false;
    }
    if (val === true) {
      if (renderedGraphSettings.drawPropertyDraggerOnHover() === true) {
        rangeDragger.hideDragger(true);
        domainDragger.hideDragger(true);
        shadowClone.hideClone(true);
      }
      // make them visible
      clearTimeout(delayedHider);
      if (hoveredPropertyElement) {
        if (typeof hoveredPropertyElement.setHighlighting === "function") {
          hoveredPropertyElement.setHighlighting(false);
        }
        if (typeof hoveredPropertyElement.mouseEntered === "function") {
          hoveredPropertyElement.mouseEntered(false);
        }
        if (hoveredPropertyElement.focused() === false) {
          hoveredPropertyElement.labelObject().increasedLoopAngle = false;
          recalculatePositions();
          // update the loopAngles;
        }
      }
      hoveredPropertyElement = undefined;
      if (hoveredNodeElement && hoveredNodeElement !== node) {
        if (typeof hoveredNodeElement.setHoverHighlighting === "function") {
          hoveredNodeElement.setHoverHighlighting(false);
        }
        if (typeof hoveredNodeElement.mouseEntered === "function") {
          hoveredNodeElement.mouseEntered(false);
        }
        if (hoveredNodeElement.pinned() === false && graph.paused() === false) {
          hoveredNodeElement.frozen(false);
          hoveredNodeElement.locked(false);
        }
      }
      hoveredNodeElement = node;
      deleteGroupElement.classed("hidden", false);
      setDeleteHoverElementPosition(node);

      deleteGroupElement
        .selectAll("*")
        .on("click", function (event) {
          if (touchBehaviour && node.focused() === false) {
            renderedGraphSettings.focuserModule().handle(null, node);
            return;
          }
          graph.removeNodeViaEditor(node);
          event.stopPropagation();
        })
        .on("mouseover", function () {
          editElementHoverOn(node, touchBehaviour);
        })
        .on("mouseout", function () {
          editElementHoverOut(node, touchBehaviour);
        });

      addDataPropertyGroupElement.classed("hidden", true);
      classDragger.nodeElement
        .on("mouseover", editElementHoverOn)
        .on("mouseout", editElementHoverOut);
      classDragger.draggerObject
        .on("mouseover", editElementHoverOnHidden)
        .on("mouseout", editElementHoverOutHidden);

      // add the dragger element;
      if (node.renderType() === "round") {
        classDragger.svgRoot(draggerLayer);
        classDragger.setParentNode(node);
        classDragger.hideDragger(false);
        addDataPropertyGroupElement.classed("hidden", false);
        setAddDataPropertyHoverElementPosition(node);
        addDataPropertyGroupElement
          .selectAll("*")
          .on("click", function (event) {
            if (touchBehaviour && node.focused() === false) {
              renderedGraphSettings.focuserModule().handle(null, node);
              return;
            }
            graph.createDataTypeProperty(node);
            event.stopPropagation();
          })
          .on("mouseover", function () {
            editElementHoverOn(node, touchBehaviour);
          })
          .on("mouseout", function () {
            editElementHoverOut(node, touchBehaviour);
          });
      } else {
        classDragger.hideDragger(true);
      }
    } else {
      delayedHiddingHoverElements(node, touchBehaviour);
    }
  };

  return graph;
}

export {
  createInvalidGeometryReporter,
  createGraph as createRenderedGraphInternals,
  measureViewportElement,
  svgRenderingGuard,
  viewportTransform,
};
