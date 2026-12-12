import {
  assertCurrentOntologyElementReference,
  ontologyElementReferenceKey,
  resolveOntologyElementReference,
  truncateOntologyDerivedText,
  WEB_VOWL_OPERATION_LIMITS,
  ONTOLOGY_ELEMENT_KINDS as SEARCHABLE_ONTOLOGY_ELEMENT_KINDS,
} from "./webVowlControllerContracts.js";
import { createLanguageTools } from "../../../shared/js/util/languageTools.js";
import { selectVowlLabel } from "./vowlDisplayProjector.js";

const languageTools = createLanguageTools();

// A semantic match can expose complete facts on demand while the public adapter
// asks the same reader for a bounded copy. Weak ownership cannot retain a result
// or its captured revision after the caller releases it.
const searchNeighborhoodReaders = new WeakMap();

const RECORD_COLLECTION_FIELD_NAMES_BY_KIND = Object.freeze({
  class: "classRecords",
  datatype: "datatypeRecords",
  individual: "individualRecords",
  property: "propertyRecords",
});

const NEIGHBORHOOD_FIELD_NAMES_BY_KIND = Object.freeze({
  class: Object.freeze([
    "superclassReferences",
    "equivalentClassReferences",
    "disjointClassReferences",
  ]),
  datatype: Object.freeze([]),
  individual: Object.freeze(["classReferences"]),
  property: Object.freeze([
    "domainReferences",
    "rangeReferences",
    "superpropertyReferences",
    "inversePropertyReferences",
  ]),
});

// A described relation names the elements it relates rather than bare
// references, because a reader needs the label to recognise them and a second
// lookup per relation would make the interface query the controller in a loop.
const DESCRIBED_RELATION_FIELD_NAMES_BY_KIND = Object.freeze({
  class: Object.freeze([
    ["superclassReferences", "superclassElements"],
    ["equivalentClassReferences", "equivalentClassElements"],
    ["disjointClassReferences", "disjointClassElements"],
  ]),
  datatype: Object.freeze([]),
  individual: Object.freeze([["classReferences", "classElements"]]),
  property: Object.freeze([
    ["domainReferences", "domainElements"],
    ["rangeReferences", "rangeElements"],
    ["superpropertyReferences", "superpropertyElements"],
    ["inversePropertyReferences", "inversePropertyElements"],
    ["equivalentPropertyReferences", "equivalentPropertyElements"],
    ["subpropertyReferences", "subpropertyElements"],
  ]),
});

// A related element carries only what a reader needs to recognise and address
// it. Its label falls back to its identity when the ontology gives it none.
function describeRelatedElement(
  ontologyElementReference,
  recordsByReferenceKey,
  selectedLanguage,
) {
  const matched = recordsByReferenceKey.get(
    ontologyElementReferenceKey(ontologyElementReference),
  );
  return Object.freeze({
    ontologyElementReference,
    displayLabel:
      matched === undefined
        ? elementIdentitySortKey(ontologyElementReference)
        : displayLabelForRecord(matched.elementRecord, selectedLanguage),
    iri: elementIri(ontologyElementReference),
  });
}

const EXACT_LABEL_RANK = 0;
const LABEL_PREFIX_RANK = 1;
const LABEL_CONTAINS_RANK = 2;
// An equivalent's label identifies the element it is equivalent to, which is
// how the original search reached a class by the name of its equivalent. It
// ranks below every direct label match so a direct hit still wins, and above
// the IRI ranks because it is a name a reader would recognise.
const EQUIVALENT_LABEL_RANK = 3;
const IRI_CONTAINS_RANK = 4;
const NO_MATCH_RANK = Number.MAX_SAFE_INTEGER;

function assertPlainRecord(candidate, description) {
  if (
    candidate === null ||
    typeof candidate !== "object" ||
    Array.isArray(candidate)
  ) {
    throw new TypeError(`${description} must be a plain object.`);
  }
}

function assertAgreeingLoadGeneration(
  ontologyInspectionSnapshot,
  visibleRenderedGraphSnapshot,
) {
  assertPlainRecord(ontologyInspectionSnapshot, "ontologyInspectionSnapshot");
  assertPlainRecord(
    visibleRenderedGraphSnapshot,
    "visibleRenderedGraphSnapshot",
  );
  if (
    ontologyInspectionSnapshot.loadGeneration !==
    visibleRenderedGraphSnapshot.loadGeneration
  ) {
    throw new RangeError(
      "The inspection and visible snapshots must share one load generation.",
    );
  }
  return ontologyInspectionSnapshot.loadGeneration;
}

function createVisibleReferenceKeySet(visibleRenderedGraphSnapshot) {
  const visibleReferenceKeys = new Set();
  for (const ontologyElementReference of [
    ...visibleRenderedGraphSnapshot.visibleElementReferences,
    ...visibleRenderedGraphSnapshot.visibleRelationshipReferences,
  ]) {
    visibleReferenceKeys.add(
      ontologyElementReferenceKey(ontologyElementReference),
    );
  }
  return visibleReferenceKeys;
}

function selectLocalizedText(localizedTextRecords, selectedLanguage) {
  const textByLanguage = Object.fromEntries(
    localizedTextRecords.map(({ languageTag, text }) => [
      languageTag ?? "undefined",
      text,
    ]),
  );
  return languageTools.textInLanguage(textByLanguage, selectedLanguage) ?? null;
}

function boundOntologyDerivedText(ontologyDerivedText, truncationTracker) {
  if (ontologyDerivedText === null) {
    return null;
  }
  const truncation = truncateOntologyDerivedText(ontologyDerivedText);
  if (truncation.isTruncated) {
    truncationTracker.isTruncated = true;
  }
  return truncation.ontologyDerivedText;
}

function boundResultCollection(
  resultEntries,
  maximumEntryCount,
  truncationTracker,
) {
  // An absent ceiling means the caller accepts every entry.
  if (maximumEntryCount === undefined) {
    return [...resultEntries];
  }
  const retainedEntries = [];
  for (const entry of resultEntries) {
    if (retainedEntries.length === maximumEntryCount) {
      truncationTracker.isTruncated = true;
      break;
    }
    retainedEntries.push(entry);
  }
  return Object.freeze(retainedEntries);
}

function* relationReferences(record, field, snapshot) {
  yield* record[field] ?? [];
  const ownKey = ontologyElementReferenceKey(record.ontologyElementReference);
  for (const index of record.relationGroups?.[field] ?? []) {
    for (const reference of snapshot.relationGroups[index]) {
      if (ontologyElementReferenceKey(reference) !== ownKey) {
        yield reference;
      }
    }
  }
}

function createTruncationTracker() {
  return { isTruncated: false };
}

function elementIri(ontologyElementReference) {
  return typeof ontologyElementReference.iri === "string"
    ? ontologyElementReference.iri
    : null;
}

function elementIdentitySortKey(ontologyElementReference) {
  return (
    elementIri(ontologyElementReference) ?? ontologyElementReference.localId
  );
}

function displayLabelForRecord(elementRecord, selectedLanguage) {
  if (elementRecord.canonicalDisplay) {
    return selectVowlLabel({
      ...elementRecord.canonicalDisplay,
      ...(selectedLanguage === null || selectedLanguage === "default"
        ? {}
        : {
            selection: {
              mode: "language",
              range: selectedLanguage.toLowerCase(),
            },
          }),
    });
  }
  const localizedLabel = selectLocalizedText(
    elementRecord.labelRecords,
    selectedLanguage,
  );
  if (localizedLabel !== null) {
    return localizedLabel;
  }
  return elementIdentitySortKey(elementRecord.ontologyElementReference);
}

function labelMatchRank(labelTexts, normalizedQuery) {
  let bestRank = NO_MATCH_RANK;
  for (const labelText of labelTexts) {
    const normalizedLabel = labelText.toLowerCase();
    if (normalizedLabel === normalizedQuery) {
      return EXACT_LABEL_RANK;
    }
    if (normalizedLabel.startsWith(normalizedQuery)) {
      bestRank = Math.min(bestRank, LABEL_PREFIX_RANK);
    } else if (normalizedLabel.includes(normalizedQuery)) {
      bestRank = Math.min(bestRank, LABEL_CONTAINS_RANK);
    }
  }
  return bestRank;
}

function matchRankForRecord(
  elementRecord,
  normalizedQuery,
  labelTextsByReferenceKey,
  matchingGroups,
) {
  const labelTexts = elementRecord.labelRecords.map(({ text }) => text);
  const rank = labelMatchRank(labelTexts, normalizedQuery);
  if (rank !== NO_MATCH_RANK) {
    return rank;
  }
  const equivalentLabelTexts = (
    elementRecord.equivalentClassReferences ?? []
  ).flatMap(
    (equivalentReference) =>
      labelTextsByReferenceKey.get(
        ontologyElementReferenceKey(equivalentReference),
      ) ?? [],
  );
  if (
    labelMatchRank(equivalentLabelTexts, normalizedQuery) !== NO_MATCH_RANK ||
    (elementRecord.relationGroups?.equivalentClassReferences ?? []).some(
      (index) => matchingGroups.has(index),
    )
  ) {
    return EQUIVALENT_LABEL_RANK;
  }
  const iri = elementIri(elementRecord.ontologyElementReference);
  if (iri !== null && iri.toLowerCase().includes(normalizedQuery)) {
    return IRI_CONTAINS_RANK;
  }
  return NO_MATCH_RANK;
}

// An equivalence names another record by reference, so its labels have to be
// looked up rather than read from the record that carries the equivalence.
function indexLabelTextsByReferenceKey(ontologyInspectionSnapshot) {
  const labelTextsByReferenceKey = new Map();
  for (const elementRecord of ontologyInspectionSnapshot.classRecords) {
    const key = ontologyElementReferenceKey(
      elementRecord.ontologyElementReference,
    );
    const labelTexts = labelTextsByReferenceKey.get(key) ?? [];
    labelTexts.push(...elementRecord.labelRecords.map(({ text }) => text));
    labelTextsByReferenceKey.set(key, labelTexts);
  }
  return labelTextsByReferenceKey;
}

function createNeighborhoodFacts(
  elementRecord,
  kind,
  snapshot,
  maximumEntryCount,
  truncationTracker,
) {
  const neighborhoodFacts = {};
  for (const neighborhoodFieldName of NEIGHBORHOOD_FIELD_NAMES_BY_KIND[kind]) {
    neighborhoodFacts[neighborhoodFieldName] = Object.freeze(
      boundResultCollection(
        relationReferences(elementRecord, neighborhoodFieldName, snapshot),
        maximumEntryCount,
        truncationTracker,
      ),
    );
  }
  return Object.freeze(neighborhoodFacts);
}

function assertNonEmptyQuery(query) {
  if (typeof query !== "string" || query.trim().length === 0) {
    throw new TypeError("An ontology search query must be a non-empty string.");
  }
}

function resolveRequestedKinds(kinds) {
  if (kinds === undefined) {
    return SEARCHABLE_ONTOLOGY_ELEMENT_KINDS;
  }
  if (!Array.isArray(kinds) || kinds.length === 0) {
    throw new TypeError(
      "Requested ontology-element kinds must be a non-empty array.",
    );
  }
  for (const kind of kinds) {
    if (!SEARCHABLE_ONTOLOGY_ELEMENT_KINDS.includes(kind)) {
      throw new TypeError(`Unsupported ontology-element kind: ${kind}`);
    }
  }
  return kinds;
}

// A caller that needs a bounded answer says so. The WebMCP tool contract
// supplies that bound for an agent; the interface lists every match, as it
// always has.
function resolveMatchLimit(limit) {
  if (limit === undefined) {
    return undefined;
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("A search limit must be a positive integer.");
  }
  return limit;
}

// Drawn occurrences may repeat a semantic identity with additional labels or
// relations. Merge those facts before matching so every alias remains searchable.
function searchFactKey(field, value) {
  if (field.endsWith("References")) {
    return ontologyElementReferenceKey(value);
  }
  if (typeof value === "string") {
    return value;
  }
  const tuple =
    field === "annotationRecords"
      ? [
          value.localName,
          value.propertyIri,
          value.languageTag,
          value.text,
          value.valueKind,
        ]
      : [value.languageTag, value.text];
  // Snapshot contracts define these exact scalar fields. Tuple positions
  // distinguish values independently of object member order.
  return JSON.stringify(tuple);
}

function semanticSearchRecords(records) {
  const merged = new Map();
  for (const record of records) {
    const key = ontologyElementReferenceKey(record.ontologyElementReference);
    const previous = merged.get(key);
    if (previous === undefined) {
      merged.set(key, { ...record });
      continue;
    }
    for (const [field, values] of Object.entries(record)) {
      if (Array.isArray(values)) {
        const combined =
          field === "labelRecords"
            ? [...values, ...(previous[field] ?? [])]
            : [...(previous[field] ?? []), ...values];
        previous[field] = [
          ...new Map(
            combined.map((value) => [searchFactKey(field, value), value]),
          ).values(),
        ];
      }
    }
  }
  return [...merged.values()];
}

function indexDescriptionRecords(ontologyInspectionSnapshot) {
  const recordsByReferenceKey = new Map();
  for (const [kind, collectionFieldName] of Object.entries(
    RECORD_COLLECTION_FIELD_NAMES_BY_KIND,
  )) {
    for (const elementRecord of ontologyInspectionSnapshot[
      collectionFieldName
    ]) {
      const key = ontologyElementReferenceKey(
        elementRecord.ontologyElementReference,
      );
      if (!recordsByReferenceKey.has(key)) {
        recordsByReferenceKey.set(key, { elementRecord, kind });
      }
    }
  }

  return recordsByReferenceKey;
}

function collectSemanticReferences(ontologyInspectionSnapshot) {
  return Object.values(RECORD_COLLECTION_FIELD_NAMES_BY_KIND).flatMap(
    (collection) =>
      ontologyInspectionSnapshot[collection].map(
        (record) => record.ontologyElementReference,
      ),
  );
}

function findOntologyElements(request, preparation, { paged = false } = {}) {
  const {
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
    query,
    kinds,
    includeNeighborhood = false,
    language,
  } = request;
  const loadGeneration = assertAgreeingLoadGeneration(
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
  );
  assertNonEmptyQuery(query);
  const requestedKinds = resolveRequestedKinds(kinds);
  const selectedLanguage = language ?? null;
  const visibleReferenceKeys = createVisibleReferenceKeySet(
    visibleRenderedGraphSnapshot,
  );
  const normalizedQuery = query.trim().toLowerCase();

  const labelTextsByReferenceKey =
    preparation?.labelTextsByReferenceKey ??
    indexLabelTextsByReferenceKey(ontologyInspectionSnapshot);
  const matchingGroups = new Set();
  for (const [index, group] of (
    ontologyInspectionSnapshot.relationGroups ?? []
  ).entries()) {
    if (
      group.some(
        (reference) =>
          labelMatchRank(
            labelTextsByReferenceKey.get(
              ontologyElementReferenceKey(reference),
            ) ?? [],
            normalizedQuery,
          ) !== NO_MATCH_RANK,
      )
    ) {
      matchingGroups.add(index);
    }
  }
  const rankedMatches = [];
  for (const kind of new Set(requestedKinds)) {
    const elementRecords =
      ontologyInspectionSnapshot[RECORD_COLLECTION_FIELD_NAMES_BY_KIND[kind]];
    for (const elementRecord of preparation?.recordsByKind.get(kind) ??
      semanticSearchRecords(elementRecords)) {
      const matchRank = matchRankForRecord(
        elementRecord,
        normalizedQuery,
        labelTextsByReferenceKey,
        matchingGroups,
      );
      if (matchRank === NO_MATCH_RANK) {
        continue;
      }
      rankedMatches.push({
        elementRecord,
        kind,
        kindRank: SEARCHABLE_ONTOLOGY_ELEMENT_KINDS.indexOf(kind),
        matchRank,
      });
    }
  }

  rankedMatches.sort((leftMatch, rightMatch) => {
    if (leftMatch.matchRank !== rightMatch.matchRank) {
      return leftMatch.matchRank - rightMatch.matchRank;
    }
    if (leftMatch.kindRank !== rightMatch.kindRank) {
      return leftMatch.kindRank - rightMatch.kindRank;
    }
    return elementIdentitySortKey(
      leftMatch.elementRecord.ontologyElementReference,
    ).localeCompare(
      elementIdentitySortKey(rightMatch.elementRecord.ontologyElementReference),
    );
  });

  function createMatch({ elementRecord, kind }) {
    const ontologyElementReference = structuredClone(
      elementRecord.ontologyElementReference,
    );
    const match = {
      ontologyElementReference,
      kind,
      displayLabel: displayLabelForRecord(elementRecord, selectedLanguage),
      iri: elementIri(ontologyElementReference),
      isFocusable: visibleReferenceKeys.has(
        ontologyElementReferenceKey(ontologyElementReference),
      ),
    };
    if (includeNeighborhood) {
      // A public page may retain only a few matches. Keep the full answer lazy
      // so omitted matches do not expand every equivalence group first.
      let facts;
      const readFacts = (maximumEntryCount, truncationTracker) =>
        Object.freeze(
          structuredClone(
            createNeighborhoodFacts(
              elementRecord,
              kind,
              ontologyInspectionSnapshot,
              maximumEntryCount,
              truncationTracker,
            ),
          ),
        );
      searchNeighborhoodReaders.set(match, readFacts);
      Object.defineProperty(match, "neighborhoodFacts", {
        enumerable: true,
        get() {
          facts ??= readFacts();
          return facts;
        },
      });
    }
    return Object.freeze(match);
  }

  // Rank all semantic identities for exact totals, then clone and label only
  // the requested page. Internal queries still return the complete answer.
  if (paged) {
    return boundSearchPage(
      {
        loadGeneration,
        matches: rankedMatches,
        totalMatchCount: rankedMatches.length,
      },
      request,
      createMatch,
    );
  }
  return Object.freeze({
    loadGeneration,
    matches: Object.freeze(rankedMatches.map(createMatch)),
    totalMatchCount: rankedMatches.length,
    optionalFactsTruncated: false,
    isTruncated: false,
  });
}

// The selection details panel renders what state says is selected, so it
// needs the record behind a reference rather than the drawn element. The
// relation arrays are unbounded here because a reader is looking at one
// element rather than at a protocol-bounded result.
function describeOntologyElements(
  {
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
    ontologyElementReferences,
    language,
  },
  preparation,
) {
  const loadGeneration = assertAgreeingLoadGeneration(
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
  );
  if (!Array.isArray(ontologyElementReferences)) {
    throw new TypeError(
      "Ontology-element references must be supplied as an array.",
    );
  }
  const selectedLanguage = language ?? null;
  const recordsByReferenceKey =
    preparation?.recordsByReferenceKey ??
    indexDescriptionRecords(ontologyInspectionSnapshot);
  const semanticReferences =
    preparation?.references ??
    [...recordsByReferenceKey.values()].map(
      ({ elementRecord }) => elementRecord.ontologyElementReference,
    );

  const elementDescriptions = ontologyElementReferences.flatMap(
    (ontologyElementReference) => {
      const currentReference = assertCurrentOntologyElementReference(
        ontologyElementReference,
        loadGeneration,
      );
      const matched = recordsByReferenceKey.get(
        ontologyElementReferenceKey(
          resolveOntologyElementReference(
            currentReference,
            semanticReferences,
          ) ?? currentReference,
        ),
      );
      if (matched === undefined) {
        return [];
      }
      const { elementRecord, kind } = matched;
      const description = {
        ontologyElementReference: elementRecord.ontologyElementReference,
        kind,
        elementTypeName: elementRecord.elementTypeName,
        displayLabel: displayLabelForRecord(elementRecord, selectedLanguage),
        iri: elementIri(elementRecord.ontologyElementReference),
        commentText: selectLocalizedText(
          elementRecord.commentRecords,
          selectedLanguage,
        ),
        descriptionText: selectLocalizedText(
          elementRecord.descriptionRecords,
          selectedLanguage,
        ),
        annotationRecords: elementRecord.annotationRecords,
        characteristicNames: elementRecord.characteristicNames,
        unclassifiedAttributeNames: elementRecord.unclassifiedAttributeNames,
      };
      if (kind === "property") {
        description.cardinalityRecord = elementRecord.cardinalityRecord;
      }
      if (kind === "class") {
        const classKey = ontologyElementReferenceKey(
          elementRecord.ontologyElementReference,
        );
        description.individualElements = Object.freeze(
          ontologyInspectionSnapshot.individualRecords
            .filter((individualRecord) =>
              individualRecord.classReferences.some(
                (classReference) =>
                  ontologyElementReferenceKey(classReference) === classKey,
              ),
            )
            .map((individualRecord) =>
              describeRelatedElement(
                individualRecord.ontologyElementReference,
                recordsByReferenceKey,
                selectedLanguage,
              ),
            ),
        );
      }
      for (const [
        recordFieldName,
        describedFieldName,
      ] of DESCRIBED_RELATION_FIELD_NAMES_BY_KIND[kind]) {
        description[describedFieldName] = Object.freeze(
          [
            ...relationReferences(
              elementRecord,
              recordFieldName,
              ontologyInspectionSnapshot,
            ),
          ].map((relatedReference) =>
            describeRelatedElement(
              relatedReference,
              recordsByReferenceKey,
              selectedLanguage,
            ),
          ),
        );
      }
      return [Object.freeze(description)];
    },
  );

  return Object.freeze({
    loadGeneration,
    elementDescriptions: Object.freeze(elementDescriptions),
  });
}

function resolveFocusableOntologyElementReferences(
  {
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
    ontologyElementReferences,
  },
  semanticReferences,
) {
  const loadGeneration = assertAgreeingLoadGeneration(
    ontologyInspectionSnapshot,
    visibleRenderedGraphSnapshot,
  );
  if (!Array.isArray(ontologyElementReferences)) {
    throw new TypeError(
      "Ontology-element references must be supplied as an array.",
    );
  }

  const visibleReferenceKeys = createVisibleReferenceKeySet(
    visibleRenderedGraphSnapshot,
  );
  const focusableReferences = [];
  const unresolvedReferences = [];
  semanticReferences ??= collectSemanticReferences(ontologyInspectionSnapshot);
  for (const ontologyElementReference of ontologyElementReferences) {
    const currentReference = assertCurrentOntologyElementReference(
      ontologyElementReference,
      loadGeneration,
    );
    const exactReference = resolveOntologyElementReference(
      currentReference,
      semanticReferences,
    );
    if (
      exactReference &&
      visibleReferenceKeys.has(ontologyElementReferenceKey(exactReference))
    ) {
      focusableReferences.push(exactReference);
    } else {
      unresolvedReferences.push(currentReference);
    }
  }

  return Object.freeze({
    loadGeneration,
    focusableReferences: Object.freeze(focusableReferences),
    unresolvedReferences: Object.freeze(unresolvedReferences),
    isTruncated: false,
  });
}

/**
 * Prepare immutable inspection queries lazily. The owning read model binds this
 * object to one accepted presentation; callers supply current visibility on
 * every query. The full and paged reads share preparation, never results.
 */
export function prepareOntologyQueries(ontologyInspectionSnapshot) {
  let search;
  let description;
  let references;
  function find(request, options) {
    search ??= {
      recordsByKind: new Map(
        Object.entries(RECORD_COLLECTION_FIELD_NAMES_BY_KIND).map(
          ([kind, field]) => [
            kind,
            semanticSearchRecords(ontologyInspectionSnapshot[field]),
          ],
        ),
      ),
      labelTextsByReferenceKey: indexLabelTextsByReferenceKey(
        ontologyInspectionSnapshot,
      ),
    };
    return findOntologyElements(
      { ...request, ontologyInspectionSnapshot },
      search,
      options,
    );
  }
  return Object.freeze({
    find: (request) => find(request),
    findPage: (request) => find(request, { paged: true }),
    describe(request) {
      if (!description) {
        const recordsByReferenceKey = indexDescriptionRecords(
          ontologyInspectionSnapshot,
        );
        description = {
          recordsByReferenceKey,
          references: [...recordsByReferenceKey.values()].map(
            ({ elementRecord }) => elementRecord.ontologyElementReference,
          ),
        };
      }
      return describeOntologyElements(
        { ...request, ontologyInspectionSnapshot },
        description,
      );
    },
    resolveFocusable(request) {
      references ??= collectSemanticReferences(ontologyInspectionSnapshot);
      return resolveFocusableOntologyElementReferences(
        { ...request, ontologyInspectionSnapshot },
        references,
      );
    },
  });
}

/** Apply existing public search pagination, text and neighborhood limits. */
export function boundOntologySearchResult(result, request) {
  return boundSearchPage(result, request, (match) => match);
}

function boundSearchPage(result, { limit, offset = 0 } = {}, createMatch) {
  const matchLimit = resolveMatchLimit(limit);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(
      "A search offset must be a non-negative safe integer.",
    );
  }
  const optional = createTruncationTracker();
  const end =
    matchLimit === undefined ? result.matches.length : offset + matchLimit;
  const page =
    offset === 0 && end >= result.matches.length
      ? result.matches
      : result.matches.slice(offset, end);
  const matches = page.map((row) => {
    const match = createMatch(row);
    const readNeighborhood = searchNeighborhoodReaders.get(match);
    // Do not spread the match: that would evaluate the complete-facts getter
    // before the public limit can stop the relation iterator.
    const neighborhoodFacts = readNeighborhood
      ? readNeighborhood(WEB_VOWL_OPERATION_LIMITS.maxFocusReferences, optional)
      : match.neighborhoodFacts;
    return Object.freeze({
      ontologyElementReference: match.ontologyElementReference,
      kind: match.kind,
      displayLabel: boundOntologyDerivedText(match.displayLabel, optional),
      iri: match.iri,
      isFocusable: match.isFocusable,
      ...(neighborhoodFacts
        ? {
            neighborhoodFacts: Object.freeze(
              Object.fromEntries(
                Object.entries(neighborhoodFacts).map(([field, values]) => [
                  field,
                  boundResultCollection(
                    values,
                    WEB_VOWL_OPERATION_LIMITS.maxFocusReferences,
                    optional,
                  ),
                ]),
              ),
            ),
          }
        : {}),
    });
  });
  return Object.freeze({
    loadGeneration: result.loadGeneration,
    matches: Object.freeze(matches),
    totalMatchCount: result.totalMatchCount,
    optionalFactsTruncated: optional.isTruncated,
    isTruncated: end < result.matches.length || optional.isTruncated,
  });
}

/** Apply the existing public focus limit after complete semantic resolution. */
export function boundOntologyFocusResult(result) {
  const truncation = createTruncationTracker();
  return Object.freeze({
    loadGeneration: result.loadGeneration,
    focusableReferences: boundResultCollection(
      result.focusableReferences,
      WEB_VOWL_OPERATION_LIMITS.maxFocusReferences,
      truncation,
    ),
    unresolvedReferences: boundResultCollection(
      result.unresolvedReferences,
      WEB_VOWL_OPERATION_LIMITS.maxFocusReferences,
      truncation,
    ),
    isTruncated: truncation.isTruncated,
  });
}

/** Public inspection interface. Shared input must be deeply frozen or owned. */
export function createOntologyInspector() {
  return Object.freeze({
    getOntologySummary({
      ontologyInspectionSnapshot,
      visibleRenderedGraphSnapshot,
      appliedVisualizationView,
      sourceProvenance,
      warnings = [],
    }) {
      const loadGeneration = assertAgreeingLoadGeneration(
        ontologyInspectionSnapshot,
        visibleRenderedGraphSnapshot,
      );
      assertPlainRecord(appliedVisualizationView, "appliedVisualizationView");
      assertPlainRecord(sourceProvenance, "sourceProvenance");
      if (!Array.isArray(warnings)) {
        throw new TypeError("Summary warnings must be an array.");
      }

      const selectedLanguage = appliedVisualizationView.language ?? null;
      const ontologyHeaderRecord =
        ontologyInspectionSnapshot.ontologyHeaderRecord;

      const source = { kind: sourceProvenance.kind };
      for (const field of ["identity", "displayName"]) {
        if (sourceProvenance[field] !== undefined) {
          source[field] = sourceProvenance[field];
        }
      }
      if (sourceProvenance.sha256Hex !== undefined) {
        source.sha256Hex = sourceProvenance.sha256Hex;
      }

      return Object.freeze({
        loadGeneration,
        source: Object.freeze(source),
        ontologyHeader: Object.freeze({
          ontologyIri: ontologyHeaderRecord.ontologyIri,
          versionInformationText: ontologyHeaderRecord.versionInformationText,
          title: selectLocalizedText(
            ontologyHeaderRecord.titleRecords,
            selectedLanguage,
          ),
          description: selectLocalizedText(
            ontologyHeaderRecord.descriptionRecords,
            selectedLanguage,
          ),
          authorNames: Object.freeze([...ontologyHeaderRecord.authorNames]),
          annotationRecords: Object.freeze(
            ontologyHeaderRecord.annotationRecords.map((record) =>
              Object.freeze({
                ...record,
              }),
            ),
          ),
        }),
        elementCounts: Object.freeze({
          classCount: ontologyInspectionSnapshot.classRecords.length,
          propertyCount: ontologyInspectionSnapshot.propertyRecords.length,
          objectPropertyCount:
            ontologyInspectionSnapshot.propertyRecords.filter((record) =>
              ["owl:objectproperty", "object-property"].includes(
                record.elementTypeName?.toLowerCase(),
              ),
            ).length,
          datatypePropertyCount:
            ontologyInspectionSnapshot.propertyRecords.filter((record) =>
              ["owl:datatypeproperty", "data-property"].includes(
                record.elementTypeName?.toLowerCase(),
              ),
            ).length,
          datatypeCount: ontologyInspectionSnapshot.datatypeRecords.length,
          individualCount: ontologyInspectionSnapshot.individualRecords.length,
        }),
        visibleGraphCounts: visibleRenderedGraphSnapshot.visibleGraphCounts,
        namespaces: ontologyInspectionSnapshot.namespaceRecords,
        imports: ontologyInspectionSnapshot.importRecords,
        availableLabelLanguages:
          ontologyInspectionSnapshot.availableLabelLanguages,
        selectedLanguage,
        filters: Object.freeze({ ...appliedVisualizationView.filters }),
        warnings: Object.freeze([...warnings]),
        isTruncated: false,
      });
    },

    findOntologyElements(request) {
      return findOntologyElements(request, undefined, { paged: true });
    },
    describeOntologyElements,
    resolveFocusableOntologyElementReferences(request) {
      return boundOntologyFocusResult(
        resolveFocusableOntologyElementReferences(request),
      );
    },
  });
}
