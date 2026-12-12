import { parseUniqueJson } from "vowl/json";
import { OntologyCacheError } from "./ontologySourceIdentity.js";

const timestampFields = new Set([
  "admittedAt",
  "startedAt",
  "finishedAt",
  "acquiredAt",
  "checkedAt",
  "observedAt",
  "lastAttemptedAt",
  "lastSuccessfullyCheckedAt",
  "lastChangedAt",
  "freshUntil",
  "nextCheckAllowedAt",
  "withdrawnAt",
]);

function checkMetadataScalar(value, key) {
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new OntologyCacheError();
  }
  // Schema patterns cannot reject impossible calendar dates.
  if (
    typeof value === "string" &&
    timestampFields.has(key) &&
    new Date(value).toISOString() !== value
  ) {
    throw new OntologyCacheError();
  }
}

export function parseOntologyCacheJson(bytes) {
  try {
    return parseUniqueJson(bytes, {
      maxDepth: 32,
      checkScalar: checkMetadataScalar,
    });
  } catch {
    throw new OntologyCacheError();
  }
}
