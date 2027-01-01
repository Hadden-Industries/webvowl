import { CANONICAL_NEIGHBORHOOD_LIMITS } from "./canonicalNeighborhoodLimits.js";
import { createNodesShownIntent } from "./nodesShownContracts.js";

const WEB_VOWL_OPERATION_ERROR_CODES = Object.freeze([
  "NO_ONTOLOGY",
  "SOURCE_REJECTED",
  "LOAD_ABORTED",
  "LOAD_PENDING",
  "NODE_ORDERING_PENDING",
  "NODE_ORDERING_UNAVAILABLE",
  "LOAD_FAILED",
  "FETCH_FAILED",
  "PARSE_FAILED",
  "IMPORT_FAILED",
  "VIEW_REJECTED",
  "EDIT_REJECTED",
  "ELEMENT_NOT_FOUND",
  "ELEMENT_AMBIGUOUS",
  "LAYOUT_TIMEOUT",
  "EXPORT_FAILED",
]);

export const WEB_VOWL_CONTROLLER_STATE_FIELD_NAMES = Object.freeze([
  "status",
  "loadGeneration",
  "documentRevision",
  "source",
  "hasReusedCachedVisualization",
  "warnings",
  "view",
  "zoomScale",
  "translation",
  "layout",
  "selection",
  "selectedDocumentRecord",
  "loadProgress",
  "nodeCountStatus",
  "nodeCountAdjustment",
  "editorMode",
  "renderingStatistics",
  "temporaryPresentation",
  "error",
]);

// Fields whose meaning is bound to one load generation. Beginning a load
// resets them, so no published field can name an element of a retired
// ontology.
export const GENERATION_SCOPED_CONTROLLER_STATE_FIELDS = Object.freeze({
  documentRevision: 0,
  hasReusedCachedVisualization: false,
  selection: Object.freeze([]),
  selectedDocumentRecord: null,
  loadProgress: null,
  nodeCountStatus: null,
  nodeCountAdjustment: null,
  zoomScale: null,
  translation: null,
});

export const ONTOLOGY_ELEMENT_KINDS = Object.freeze([
  "class",
  "datatype",
  "individual",
  "property",
]);

const DEFAULT_VISUALIZATION_BASENAME = "webvowl-visualization";
const MAX_NORMALIZED_VISUALIZATION_FILENAME_CHARACTERS = 128;
export const VISUALIZATION_ARTIFACT_FORMATS = Object.freeze({
  svg: Object.freeze({ suffix: ".svg", mediaType: "image/svg+xml" }),
  "vowl-json": Object.freeze({
    suffix: ".json",
    mediaType: "application/json",
  }),
  turtle: Object.freeze({ suffix: ".ttl", mediaType: "text/turtle" }),
  latex: Object.freeze({ suffix: ".tex", mediaType: "application/x-tex" }),
});
const MAX_PUBLIC_ERROR_DETAIL_FIELD_COUNT = 10;
const MAX_PUBLIC_ERROR_DETAIL_FIELD_NAME_CHARACTERS = 64;
const PORTABLE_FILENAME_UNSAFE_PUNCTUATION = '<>:"|?*';
const PUBLIC_ERROR_DETAIL_FIELD_NAME_PATTERN = /^[a-z][A-Za-z0-9]*$/u;
const WINDOWS_RESERVED_DEVICE_BASENAME_PATTERN =
  /^(?:aux|com[1-9¹²³]|con|lpt[1-9¹²³]|nul|prn)(?:\.|$)/iu;
const validatedWebVowlOperationErrorInstances = new WeakSet();

export const WEB_VOWL_OPERATION_LIMITS = Object.freeze({
  maxRemoteSourceLocationCharacters: 2048,
  // Focus is a domain limit: the visible graph focuses at most this many
  // elements. Bounding *search results* is a protocol concern and belongs to
  // the WebMCP tool contract, so the interface can list every match.
  maxFocusReferences: 25,
  maxWarnings: 10,
  maxOntologyDerivedTextCharacters: 256,
});

function truncateWithoutSplittingSurrogatePair(text, maximumCharacters) {
  let truncatedText = text.slice(0, maximumCharacters);
  const finalCodeUnit = truncatedText.charCodeAt(truncatedText.length - 1);
  if (finalCodeUnit >= 0xd800 && finalCodeUnit <= 0xdbff) {
    truncatedText = truncatedText.slice(0, -1);
  }
  return truncatedText;
}

export function truncateOntologyDerivedText(ontologyDerivedText) {
  if (typeof ontologyDerivedText !== "string") {
    throw new TypeError("Ontology-derived text must be a string.");
  }

  const maximumCharacters =
    WEB_VOWL_OPERATION_LIMITS.maxOntologyDerivedTextCharacters;
  const isTruncated = ontologyDerivedText.length > maximumCharacters;

  return Object.freeze({
    ontologyDerivedText: isTruncated
      ? truncateWithoutSplittingSurrogatePair(
          ontologyDerivedText,
          maximumCharacters,
        )
      : ontologyDerivedText,
    isTruncated,
  });
}

export function truncateResultCollection(resultEntries, maximumEntryCount) {
  if (!Array.isArray(resultEntries)) {
    throw new TypeError("Result entries must be an array.");
  }
  if (!Number.isInteger(maximumEntryCount) || maximumEntryCount < 0) {
    throw new RangeError(
      "The maximum result-entry count must be a non-negative integer.",
    );
  }

  const retainedEntryCount = Math.min(resultEntries.length, maximumEntryCount);
  const retainedEntries = [];
  for (let entryIndex = 0; entryIndex < retainedEntryCount; entryIndex += 1) {
    retainedEntries[entryIndex] = resultEntries[entryIndex];
  }

  return Object.freeze({
    retainedEntries: Object.freeze(retainedEntries),
    isTruncated: resultEntries.length > maximumEntryCount,
  });
}

function isPlainRecord(candidate) {
  if (
    candidate === null ||
    typeof candidate !== "object" ||
    Array.isArray(candidate)
  ) {
    return false;
  }
  const candidatePrototype = Object.getPrototypeOf(candidate);
  return (
    candidatePrototype === null ||
    Object.getPrototypeOf(candidatePrototype) === null
  );
}

function createBoundedPublicErrorDetails(details) {
  if (details === undefined) {
    return Object.freeze({});
  }
  if (!isPlainRecord(details)) {
    throw new TypeError("Public error details must be a plain object.");
  }

  const detailEntries = Object.entries(details);
  if (detailEntries.length > MAX_PUBLIC_ERROR_DETAIL_FIELD_COUNT) {
    throw new RangeError(
      `Public error details may contain at most ${MAX_PUBLIC_ERROR_DETAIL_FIELD_COUNT} fields.`,
    );
  }

  const boundedDetailEntries = detailEntries.map(([fieldName, fieldValue]) => {
    if (fieldName.length > MAX_PUBLIC_ERROR_DETAIL_FIELD_NAME_CHARACTERS) {
      throw new RangeError(
        `A public error-detail field name may contain at most ${MAX_PUBLIC_ERROR_DETAIL_FIELD_NAME_CHARACTERS} characters.`,
      );
    }
    if (!PUBLIC_ERROR_DETAIL_FIELD_NAME_PATTERN.test(fieldName)) {
      throw new TypeError(
        `Public error-detail field name ${JSON.stringify(fieldName)} must be a lower-camel-case identifier.`,
      );
    }
    if (typeof fieldValue === "string") {
      return [
        fieldName,
        truncateOntologyDerivedText(fieldValue).ontologyDerivedText,
      ];
    }
    if (
      fieldValue === null ||
      typeof fieldValue === "boolean" ||
      (typeof fieldValue === "number" && Number.isFinite(fieldValue))
    ) {
      return [fieldName, fieldValue];
    }
    throw new TypeError(
      `Public error detail ${fieldName} must be a bounded scalar value.`,
    );
  });

  return Object.freeze(Object.fromEntries(boundedDetailEntries));
}

export class WebVowlOperationError extends Error {
  constructor({ cause, code, details, isRetryable = false, message }) {
    if (!WEB_VOWL_OPERATION_ERROR_CODES.includes(code)) {
      throw new RangeError(`Unsupported WebVOWL operation error code: ${code}`);
    }
    if (typeof message !== "string" || message.length === 0) {
      throw new TypeError("A WebVOWL operation error requires a message.");
    }
    if (typeof isRetryable !== "boolean") {
      throw new TypeError("isRetryable must be a Boolean predicate.");
    }

    const boundedMessage =
      truncateOntologyDerivedText(message).ontologyDerivedText;
    super(boundedMessage);

    Object.defineProperty(this, "name", {
      configurable: true,
      value: "WebVowlOperationError",
    });
    if (cause !== undefined) {
      Object.defineProperty(this, "cause", {
        configurable: true,
        value: cause,
      });
    }

    this.code = code;
    this.isRetryable = isRetryable;
    this.details = createBoundedPublicErrorDetails(details);
    validatedWebVowlOperationErrorInstances.add(this);
    Object.freeze(this);
  }
}

export function toPublicWebVowlError(operationError) {
  if (!validatedWebVowlOperationErrorInstances.has(operationError)) {
    throw new TypeError(
      "Only an expected WebVowlOperationError can be projected publicly.",
    );
  }

  return Object.freeze({
    code: operationError.code,
    message: operationError.message,
    isRetryable: operationError.isRetryable,
    details: Object.freeze({ ...operationError.details }),
  });
}

function normalizedVisualizationBasename(filename, suffixPattern) {
  const pathSegments = filename.normalize("NFC").split(/[\\/]/u);
  const finalPathSegment = pathSegments.at(-1) ?? "";
  const basenameWithoutSuffix = finalPathSegment
    .trim()
    .replace(suffixPattern, "");
  return [...basenameWithoutSuffix]
    .map((character) => {
      const characterCodePoint = character.codePointAt(0);
      const isControlCharacter =
        characterCodePoint <= 0x1f || characterCodePoint === 0x7f;
      return isControlCharacter ||
        PORTABLE_FILENAME_UNSAFE_PUNCTUATION.includes(character)
        ? "-"
        : character;
    })
    .join("");
}

function prefixWindowsReservedDeviceBasename(basename) {
  return WINDOWS_RESERVED_DEVICE_BASENAME_PATTERN.test(basename)
    ? `-${basename}`
    : basename;
}

export function normalizeVisualizationFilename(
  filename = DEFAULT_VISUALIZATION_BASENAME,
  format = "svg",
) {
  if (!Object.hasOwn(VISUALIZATION_ARTIFACT_FORMATS, format)) {
    throw new TypeError("Unsupported visualization artifact format.");
  }
  const { suffix } = VISUALIZATION_ARTIFACT_FORMATS[format];
  return normalizeArtifactFilename(filename, suffix);
}

export function normalizeCanonicalVowlFilename(
  filename = DEFAULT_VISUALIZATION_BASENAME,
) {
  return normalizeArtifactFilename(
    typeof filename === "string"
      ? filename.replace(/(?:\.vowl)?\.json[ .]*$/iu, "")
      : filename,
    ".vowl.json",
  );
}

function normalizeArtifactFilename(filename, suffix) {
  const suffixPattern = new RegExp(
    `(?:${suffix.replaceAll(".", "\\.")}|[ .])+$`,
    "iu",
  );
  if (typeof filename !== "string") {
    throw new TypeError(
      "A visualization filename must be a string when provided.",
    );
  }

  let basename = normalizedVisualizationBasename(filename, suffixPattern);
  if (basename === "" || basename === "." || basename === "..") {
    basename = DEFAULT_VISUALIZATION_BASENAME;
  }
  basename = prefixWindowsReservedDeviceBasename(basename);

  const maximumBasenameCharacters =
    MAX_NORMALIZED_VISUALIZATION_FILENAME_CHARACTERS - suffix.length;
  basename = truncateWithoutSplittingSurrogatePair(
    basename,
    maximumBasenameCharacters,
  ).replace(suffixPattern, "");

  if (basename === "") {
    basename = DEFAULT_VISUALIZATION_BASENAME;
  }
  basename = prefixWindowsReservedDeviceBasename(basename);

  return `${basename}${suffix}`;
}

export function normalizeOriginalSourceFilename(
  filename = "original-source.bin",
) {
  if (typeof filename !== "string") {
    throw new TypeError("An original source filename must be a string.");
  }
  const extension = /\.[a-z0-9]{1,16}$/iu.exec(filename)?.[0] ?? ".bin";
  return normalizeArtifactFilename(filename, extension);
}

function assertOntologyElementKind(kind) {
  if (!ONTOLOGY_ELEMENT_KINDS.includes(kind)) {
    throw new TypeError(`Unsupported ontology-element kind: ${kind}`);
  }
}

function assertPositiveLoadGeneration(loadGeneration) {
  if (!Number.isInteger(loadGeneration) || loadGeneration < 1) {
    throw new TypeError("loadGeneration must be a positive integer.");
  }
}

/** Distinguish punned entities and generation-scoped anonymous references. */
export const ONTOLOGY_ROLE_KINDS = Object.freeze({
  class: Object.freeze(["class", "rdf-class"]),
  datatype: Object.freeze(["datatype"]),
  individual: Object.freeze(["individual"]),
  property: Object.freeze([
    "object-property",
    "data-property",
    "annotation-property",
    "rdf-property",
  ]),
});

export function ontologyElementReferenceKey(reference) {
  const kind =
    reference.roleKind === undefined
      ? [reference.kind]
      : [reference.kind, reference.roleKind];
  return typeof reference.iri === "string"
    ? JSON.stringify([...kind, reference.iri])
    : JSON.stringify([
        ...kind,
        String(reference.loadGeneration),
        reference.localId,
      ]);
}

export function createOntologyElementReference({
  iri,
  kind,
  loadGeneration,
  localId,
  roleKind,
}) {
  assertOntologyElementKind(kind);
  if (roleKind !== undefined && !ONTOLOGY_ROLE_KINDS[kind].includes(roleKind)) {
    throw new TypeError(
      "The ontology role kind does not match the element kind.",
    );
  }
  const role = roleKind === undefined ? {} : { roleKind };

  if (typeof iri === "string" && iri.length > 0) {
    return Object.freeze({ kind, ...role, iri });
  }

  assertPositiveLoadGeneration(loadGeneration);
  if (typeof localId !== "string" || localId.length === 0) {
    throw new TypeError(
      "An anonymous ontology element requires a non-empty localId.",
    );
  }

  return Object.freeze({ kind, ...role, loadGeneration, localId });
}

/** Probe the complete identity index, including roles that have no visible drawing. */
export function resolveOntologyElementKey(reference, index) {
  const key = ontologyElementReferenceKey(reference);
  let match = index.has(key) ? key : undefined;
  if (reference.roleKind !== undefined) {
    return match;
  }
  // A role-less record is a possible match too. Use the same finite role
  // vocabulary as admission so resolving a group never scans the ontology.
  for (const roleKind of ONTOLOGY_ROLE_KINDS[reference.kind]) {
    const candidate = ontologyElementReferenceKey({ ...reference, roleKind });
    if (!index.has(candidate)) {
      continue;
    }
    if (match !== undefined) {
      throw new WebVowlOperationError({
        code: "ELEMENT_AMBIGUOUS",
        message: "Choose the specific semantic role for this ontology element.",
        details: { referenceKind: reference.kind },
      });
    }
    match = candidate;
  }
  return match;
}

export function resolveOntologyElementReference(reference, candidates) {
  const index = new Map();
  for (const candidate of candidates) {
    index.set(ontologyElementReferenceKey(candidate), candidate);
  }
  return index.get(resolveOntologyElementKey(reference, index));
}

function createElementNotFoundError(referenceKind, cause) {
  return new WebVowlOperationError({
    cause,
    code: "ELEMENT_NOT_FOUND",
    details: referenceKind === undefined ? undefined : { referenceKind },
    message: "The ontology element reference is not current or valid.",
  });
}

export function assertCurrentOntologyElementReference(
  ontologyElementReference,
  currentLoadGeneration,
) {
  assertPositiveLoadGeneration(currentLoadGeneration);

  let referenceKind;
  let normalizedReference;
  try {
    if (
      ontologyElementReference === null ||
      typeof ontologyElementReference !== "object" ||
      Array.isArray(ontologyElementReference)
    ) {
      throw new TypeError("An ontology-element reference must be an object.");
    }

    referenceKind =
      typeof ontologyElementReference.kind === "string"
        ? ontologyElementReference.kind
        : undefined;

    const referenceFieldNames = Object.keys(ontologyElementReference).sort();
    const isStableReference = typeof ontologyElementReference.iri === "string";
    const expectedFieldNames = isStableReference
      ? ["iri", "kind"]
      : ["kind", "loadGeneration", "localId"];
    if (Object.hasOwn(ontologyElementReference, "roleKind")) {
      expectedFieldNames.push("roleKind");
      expectedFieldNames.sort();
    }
    if (
      referenceFieldNames.length !== expectedFieldNames.length ||
      referenceFieldNames.some(
        (fieldName, index) => fieldName !== expectedFieldNames[index],
      )
    ) {
      throw new TypeError(
        "An ontology-element reference has an invalid field set.",
      );
    }

    normalizedReference = createOntologyElementReference(
      ontologyElementReference,
    );
  } catch (error) {
    throw createElementNotFoundError(referenceKind, error);
  }

  if (
    "loadGeneration" in normalizedReference &&
    normalizedReference.loadGeneration !== currentLoadGeneration
  ) {
    throw createElementNotFoundError(normalizedReference.kind);
  }
  return normalizedReference;
}

function cloneAndFreezeControllerStateValue(stateValue, ancestorObjects) {
  if (
    stateValue === null ||
    typeof stateValue === "string" ||
    typeof stateValue === "boolean" ||
    stateValue === undefined
  ) {
    return stateValue;
  }
  if (typeof stateValue === "number" && Number.isFinite(stateValue)) {
    return stateValue;
  }
  if (typeof stateValue !== "object") {
    throw new TypeError("Controller state must contain only plain data.");
  }
  if (ancestorObjects.has(stateValue)) {
    throw new TypeError("Controller state must not contain cycles.");
  }

  ancestorObjects.add(stateValue);
  let clonedStateValue;
  if (Array.isArray(stateValue)) {
    clonedStateValue = [];
    for (let index = 0; index < stateValue.length; index += 1) {
      clonedStateValue.push(
        cloneAndFreezeControllerStateValue(stateValue[index], ancestorObjects),
      );
    }
  } else {
    if (!isPlainRecord(stateValue)) {
      throw new TypeError("Controller state must contain only plain objects.");
    }
    if (
      Object.getOwnPropertySymbols(stateValue).some((symbol) =>
        Object.prototype.propertyIsEnumerable.call(stateValue, symbol),
      )
    ) {
      throw new TypeError(
        "Controller state must not contain enumerable symbol fields.",
      );
    }
    clonedStateValue = Object.fromEntries(
      Object.entries(stateValue).map(([fieldName, fieldValue]) => [
        fieldName,
        cloneAndFreezeControllerStateValue(fieldValue, ancestorObjects),
      ]),
    );
  }
  ancestorObjects.delete(stateValue);
  return Object.freeze(clonedStateValue);
}

export function freezeWebVowlControllerState(controllerState) {
  if (
    controllerState === null ||
    typeof controllerState !== "object" ||
    Array.isArray(controllerState)
  ) {
    throw new TypeError("Controller state must be a plain object.");
  }
  return cloneAndFreezeControllerStateValue(controllerState, new WeakSet());
}

export function createWebVowlControllerState(controllerState) {
  if (
    controllerState === null ||
    typeof controllerState !== "object" ||
    Array.isArray(controllerState)
  ) {
    throw new TypeError("Controller state must be a plain object.");
  }
  // The published state is the whole application's read interface, so the
  // field set is asserted rather than inferred from whichever reducer ran
  // last. Without this a branch can introduce a field that no consumer knows
  // to clear, which is how a selection outlived its load generation.
  const actualFieldNames = Object.keys(controllerState).sort();
  const expectedFieldNames = [...WEB_VOWL_CONTROLLER_STATE_FIELD_NAMES].sort();
  if (
    actualFieldNames.length !== expectedFieldNames.length ||
    actualFieldNames.some(
      (fieldName, fieldIndex) => fieldName !== expectedFieldNames[fieldIndex],
    )
  ) {
    throw new TypeError("The controller state has an invalid field set.");
  }
  // A draft is observable without claiming that its requested count is drawn.
  const adjustment = controllerState.nodeCountAdjustment;
  if (adjustment !== null) {
    if (
      !isPlainRecord(adjustment) ||
      Object.keys(adjustment).sort().join(",") !==
        "requestedNodesShown,status" ||
      !["pending", "applying"].includes(adjustment.status)
    ) {
      throw new TypeError(
        "Node-count adjustment must describe one pending or applying intent.",
      );
    }
    createNodesShownIntent(adjustment.requestedNodesShown);
  }
  const temporary = controllerState.temporaryPresentation;
  if (temporary !== null) {
    if (
      !isPlainRecord(temporary) ||
      Object.keys(temporary).sort().join(",") !==
        "counts,documentRevision,kind,loadGeneration" ||
      temporary.kind !== "neighborhood" ||
      !Number.isSafeInteger(temporary.loadGeneration) ||
      temporary.loadGeneration < 1 ||
      !Number.isSafeInteger(temporary.documentRevision) ||
      temporary.documentRevision < 0 ||
      temporary.loadGeneration !== controllerState.loadGeneration ||
      temporary.documentRevision !== controllerState.documentRevision ||
      !isPlainRecord(temporary.counts) ||
      Object.keys(temporary.counts).sort().join(",") !== "edges,labels,nodes" ||
      Object.entries(temporary.counts).some(
        ([name, count]) =>
          !Number.isSafeInteger(count) ||
          count < 0 ||
          count > CANONICAL_NEIGHBORHOOD_LIMITS[name],
      )
    ) {
      throw new TypeError(
        "Temporary presentation must describe a bounded neighborhood of the current document revision.",
      );
    }
  }
  return freezeWebVowlControllerState(controllerState);
}

export function createVowlDocumentRecordTarget(target) {
  if (isPlainRecord(target) && Object.hasOwn(target, "recordToken")) {
    if (
      Object.keys(target).length !== 2 ||
      !Number.isSafeInteger(target.recordToken) ||
      target.recordToken < 1
    ) {
      throw new TypeError(
        "A semantic document target requires its generation and positive record token.",
      );
    }
    assertPositiveLoadGeneration(target.loadGeneration);
    return Object.freeze({
      loadGeneration: target.loadGeneration,
      recordToken: target.recordToken,
    });
  }
  if (
    !isPlainRecord(target) ||
    Object.keys(target).length !== 2 ||
    !["class", "datatype", "property"].includes(target.collection) ||
    typeof target.recordId !== "string" ||
    target.recordId.length === 0
  ) {
    throw new TypeError(
      "A VOWL document record target requires exactly its collection and record ID.",
    );
  }
  return Object.freeze({
    collection: target.collection,
    recordId: target.recordId,
  });
}
