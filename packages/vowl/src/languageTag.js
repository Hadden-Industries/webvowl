// RFC 5646 §2.1. Regular grandfathered tags already match langtag.
const irregular =
  /^(?:en-GB-oed|i-(?:ami|bnn|default|enochian|hak|klingon|lux|mingo|navajo|pwn|tao|tay|tsu)|sgn-(?:BE-FR|BE-NL|CH-DE))$/i;

// Only two- and three-letter languages permit up to three extlangs.
// Script and region follow. Each optional production must end at a boundary
// so that, for example, a five-letter variant cannot lose its first four letters.
const prefix =
  /^(?:[a-z]{2,3}(?:-[a-z]{3}(?=-|$)){0,3}|[a-z]{4,8})(?=-|$)(?:-[a-z]{4}(?=-|$))?(?:-(?:[a-z]{2}|[0-9]{3})(?=-|$))?/i;

/** Validate before lowercasing. Non-Unicode /i keeps the grammar ASCII-only. */
export function normalizeLanguageTag(value, budget) {
  if (irregular.test(value)) {
    return value.toLowerCase();
  }
  let privateUse = /^[xX]-/.test(value);
  let offset = privateUse ? 1 : prefix.exec(value)?.[0].length;
  if (!offset) {
    return undefined;
  }

  // Read just one bounded subtag per poll, including in long private-use tails.
  const subtag = /-([A-Za-z0-9]{1,8})(?=-|$)/y;
  let variants;
  let singletons;
  let needsContent = privateUse;
  while (offset < value.length) {
    budget.poll();
    subtag.lastIndex = offset;
    const part = subtag.exec(value)?.[1].toLowerCase();
    if (!part) {
      return undefined;
    }
    offset = subtag.lastIndex;
    if (privateUse) {
      needsContent = false;
    } else if (part.length === 1) {
      if (needsContent) {
        return undefined;
      }
      singletons ??= new Set();
      if (singletons.has(part)) {
        return undefined;
      }
      singletons.add(part);
      privateUse = part === "x";
      needsContent = true;
    } else if (singletons) {
      needsContent = false;
    } else {
      if (part.length < 5 && !/^[0-9]...$/.test(part)) {
        return undefined;
      }
      variants ??= new Set();
      if (variants.has(part)) {
        return undefined;
      }
      variants.add(part);
    }
  }
  return needsContent ? undefined : value.toLowerCase();
}
