import { OWLOntologyLoaderConfiguration } from "owlapi/model";

const UTF16_CHUNK_LENGTH = 4096;
const MAXIMUM_UTF8_BYTES_PER_CODE_UNIT = 3;
const encoder = new TextEncoder();

function inputByteLimitExceeded() {
  const error = new RangeError(
    "The document exceeds the owning parser's input byte limit.",
  );
  error.code = "RESOURCE_LIMIT_EXCEEDED";
  error.stage = "acquisition";
  error.resource = "maxInputBytes";
  return error;
}

export function assertCanonicalInputByteLength(byteLength) {
  if (byteLength > OWLOntologyLoaderConfiguration.defaults().maxInputBytes) {
    throw inputByteLimitExceeded();
  }
}

/** Check primitive paste text against the same limit as acquired bytes. */
export function assertCanonicalInputTextByteLimit(text) {
  if (typeof text !== "string") {
    return;
  }
  const maximumBytes = OWLOntologyLoaderConfiguration.defaults().maxInputBytes;
  const codeUnitCount = text.length;
  // In UTF-8, a UTF-16 code unit accounts for at least one byte and at most
  // three on average, including paired and unpaired surrogates.
  if (codeUnitCount > maximumBytes) {
    throw inputByteLimitExceeded();
  }
  if (codeUnitCount * MAXIMUM_UTF8_BYTES_PER_CODE_UNIT <= maximumBytes) {
    return;
  }

  const scratch = new Uint8Array(
    UTF16_CHUNK_LENGTH * MAXIMUM_UTF8_BYTES_PER_CODE_UNIT,
  );
  let writtenBytes = 0;
  let start = 0;
  while (start < codeUnitCount) {
    let end = Math.min(start + UTF16_CHUNK_LENGTH, codeUnitCount);
    const lastCodeUnit = text.charCodeAt(end - 1);
    if (
      end < codeUnitCount &&
      lastCodeUnit >= 0xd800 &&
      lastCodeUnit <= 0xdbff
    ) {
      // The next chunk decides whether this high surrogate is paired or lone.
      end -= 1;
    }
    const { written } = encoder.encodeInto(text.slice(start, end), scratch);
    writtenBytes += written;
    if (writtenBytes + (codeUnitCount - end) > maximumBytes) {
      throw inputByteLimitExceeded();
    }
    start = end;
  }
}
