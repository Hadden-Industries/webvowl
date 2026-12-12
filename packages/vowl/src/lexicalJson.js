import { at, fail, VowlError } from "./errors.js";
import { prohibitedScalar, utf8Length } from "./snapshot.js";
import { categories } from "./profiles.js";

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const MINUS = 0x2d;
const COMMA = 0x2c;
const OBJECT = 0x7b;
const ARRAY = 0x5b;
const END_OBJECT = 0x7d;
const END_ARRAY = 0x5d;
const primaryCollections = new Set(
  Object.keys(categories).map((name) => `/structural/${name}`),
);

const isDigit = (byte) => byte >= 0x30 && byte <= 0x39;
const isWhitespace = (byte) =>
  byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;

function syntax(byteOffset, pointer) {
  fail("JSON_SYNTAX", pointer, { byteOffset });
}

// Validate the complete encoding first. A later invalid byte takes precedence
// even over a leading BOM or an earlier JSON grammar error (VOWL A7).
function validateEncoding(bytes, decoder, budget) {
  const block = 1024;
  try {
    for (let i = 0; i < bytes.length; i += block) {
      budget?.check();
      decoder.decode(bytes.subarray(i, i + block), { stream: true });
    }
    decoder.decode();
  } catch (error) {
    if (error instanceof VowlError) {
      throw error;
    }
    budget?.reportHostLimit(error);
    fail("JSON_INVALID_UTF8");
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    fail("JSON_BOM", "", { byteOffset: 0 });
  }
}

function hexUnit(bytes, offset, pointer, afterHigh = false) {
  let value = 0;
  for (let i = offset; i < offset + 4; i++) {
    const byte = bytes[i];
    if (isDigit(byte)) {
      value = value * 16 + byte - 0x30;
    } else if (byte >= 0x41 && byte <= 0x46) {
      value = value * 16 + byte - 0x41 + 10;
    } else if (byte >= 0x61 && byte <= 0x66) {
      value = value * 16 + byte - 0x61 + 10;
    } else if (afterHigh) {
      // The previous escape is already a lone surrogate.
      fail("UNICODE_INVALID", pointer);
    } else {
      syntax(i);
    }
  }
  return value;
}

/**
 * Read one RFC 8259 text. The explicit frame stack tracks grammar and decoded
 * member names even when the caller lifts the VOWL nesting limit. The cache
 * has its own depth and scalar policy, independent of VOWL resource charges.
 */
function readJson(bytes, budget, maxDepth, checkScalar) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  validateEncoding(bytes, decoder, budget);
  let offset = 0;

  // Check scalars and decoded UTF-8 lengths in encounter order, before
  // allocating a complete string. Only an admitted escape sequence is handed
  // to the engine's string decoder. A leading U+FEFF inside a string is data.
  function readString(pointer) {
    const start = offset++;
    const total = budget?.counts.totalStringBytes ?? 0;
    const allowance = budget
      ? Math.min(
          budget.limits.stringBytes,
          budget.limits.totalStringBytes - total,
        )
      : Infinity;
    let length = 0;
    let escaped = false;
    while (bytes[offset] !== QUOTE) {
      budget?.poll();
      const byte = bytes[offset];
      if (byte === undefined || byte < 0x20) {
        syntax(offset);
      }
      offset++;
      let scalar = byte;
      if (byte === BACKSLASH) {
        escaped = true;
        const escape = bytes[offset++];
        if (escape === 0x75) {
          scalar = hexUnit(bytes, offset, pointer);
          offset += 4;
          if (scalar >= 0xd800 && scalar <= 0xdbff) {
            if (bytes[offset] !== BACKSLASH || bytes[offset + 1] !== 0x75) {
              fail("UNICODE_INVALID", pointer);
            }
            const low = hexUnit(bytes, offset + 2, pointer, true);
            if (low < 0xdc00 || low > 0xdfff) {
              fail("UNICODE_INVALID", pointer);
            }
            scalar = 0x10000 + (scalar - 0xd800) * 0x400 + low - 0xdc00;
            offset += 6;
          } else if (scalar >= 0xdc00 && scalar <= 0xdfff) {
            fail("UNICODE_INVALID", pointer);
          }
        } else if (
          ![QUOTE, BACKSLASH, 0x2f, 0x62, 0x66, 0x6e, 0x72, 0x74].includes(
            escape,
          )
        ) {
          syntax(offset - 1);
        }
        // Each short escape decodes to one allowed ASCII code point.
      } else if (byte >= 0x80) {
        // The fatal UTF-8 pass has already checked lead and continuation bytes.
        const width = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
        scalar = byte - (width === 2 ? 0xc0 : width === 3 ? 0xe0 : 0xf0);
        for (let i = 1; i < width; i++) {
          scalar = scalar * 64 + bytes[offset++] - 0x80;
        }
      }
      if (budget && prohibitedScalar(scalar)) {
        fail("UNICODE_INVALID", pointer);
      }
      length += utf8Length(scalar);
      if (length > allowance) {
        budget.bound("stringBytes", length, pointer);
        budget.bound("totalStringBytes", total + length, pointer);
      }
    }
    budget?.charge("totalStringBytes", length, pointer);
    const end = offset++;
    return escaped
      ? JSON.parse(decoder.decode(bytes.subarray(start, offset)))
      : decoder.decode(bytes.subarray(start + 1, end));
  }

  function digits() {
    if (!isDigit(bytes[offset])) {
      syntax(offset);
    }
    do {
      budget?.poll();
      offset++;
    } while (isDigit(bytes[offset]));
  }

  function readNumber(frame, pointer) {
    const start = offset;
    if (bytes[offset] === MINUS) {
      offset++;
    }
    if (bytes[offset] === 0x30) {
      offset++;
    } else {
      digits();
    }
    if (bytes[offset] === 0x2e) {
      offset++;
      digits();
    }
    if (bytes[offset] === 0x45 || bytes[offset] === 0x65) {
      offset++;
      if (bytes[offset] === 0x2b || bytes[offset] === MINUS) {
        offset++;
      }
      digits();
    }
    const value = Number(decoder.decode(bytes.subarray(start, offset)));
    if (!Number.isFinite(value) || (budget && Object.is(value, -0))) {
      // An inadmissible number fails at the byte after it. A grammar
      // failure there (including truncation inside a container) wins a tie.
      const next = bytes[offset];
      const terminates = frame
        ? next === COMMA || next === frame.close
        : offset === bytes.length;
      if (!isWhitespace(next) && !terminates) {
        syntax(offset, next === undefined ? "" : undefined);
      }
      fail("NUMBER_INVALID", pointer, { byteOffset: start });
    }
    return value;
  }

  function literal(word, value) {
    for (let i = 0; i < word.length; i++) {
      if (bytes[offset] !== word.charCodeAt(i)) {
        syntax(offset);
      }
      offset++;
    }
    return value;
  }

  const frames = [];
  let result;
  let expect = "value";
  for (;;) {
    budget?.check();
    while (isWhitespace(bytes[offset])) {
      budget?.poll();
      offset++;
    }
    const byte = bytes[offset];
    const frame = frames.at(-1);
    if (!frame && expect === "separator") {
      if (offset !== bytes.length) {
        syntax(offset);
      }
      return result;
    }
    if (offset === bytes.length) {
      syntax(offset, "");
    }
    if (
      frame &&
      byte === frame.close &&
      (expect === "first" || expect === "separator")
    ) {
      frames.pop();
      offset++;
      expect = "separator";
      continue;
    }
    if (expect === "separator") {
      if (byte !== COMMA) {
        syntax(offset);
      }
      offset++;
      expect = frame.object ? "name" : "value";
      continue;
    }
    if (expect === "name" || (expect === "first" && frame.object)) {
      if (byte !== QUOTE) {
        syntax(offset);
      }
      const start = offset;
      const name = readString(undefined);
      if (Object.hasOwn(frame.value, name)) {
        fail("JSON_DUPLICATE_MEMBER", at(frame.pointer, name), {
          byteOffset: start,
        });
      }
      frame.key = name;
      expect = "colon";
      continue;
    }
    if (expect === "colon") {
      if (byte !== 0x3a) {
        syntax(offset);
      }
      offset++;
      expect = "value";
      continue;
    }

    const pointer = frame
      ? at(frame.pointer, frame.object ? frame.key : frame.value.length)
      : "";
    const opens = byte === OBJECT || byte === ARRAY;
    let value;
    if (opens) {
      const depth = frames.length + 1;
      if (budget) {
        budget.bound("depth", depth, pointer);
        // Only /structural/<collection> can hold primary records. Hashing
        // every nested pointer would flatten long repeated path prefixes.
        const primary =
          depth === 4 && !frame.object && primaryCollections.has(frame.pointer);
        budget.charge(
          primary ? "primaryRecords" : "embeddedValues",
          1,
          pointer,
        );
      } else if (depth > maxDepth) {
        throw new RangeError("JSON nesting limit exceeded");
      }
      value = byte === OBJECT ? {} : [];
      offset++;
    } else if (byte === QUOTE) {
      value = readString(pointer);
    } else if (byte === MINUS || isDigit(byte)) {
      value = readNumber(frame, pointer);
    } else if (byte === 0x74) {
      value = literal("true", true);
    } else if (byte === 0x66) {
      value = literal("false", false);
    } else if (byte === 0x6e) {
      value = literal("null", null);
    } else {
      syntax(offset);
    }
    if (!opens) {
      checkScalar?.(value, frame?.key);
    }
    if (!frame) {
      result = value;
    } else if (frame.object) {
      // Match JSON.parse even for "__proto__" and inherited property names.
      Object.defineProperty(frame.value, frame.key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      frame.value.push(value);
    }
    if (opens) {
      frames.push({
        value,
        pointer,
        object: byte === OBJECT,
        close: byte === OBJECT ? END_OBJECT : END_ARRAY,
        key: undefined,
      });
      expect = "first";
    } else {
      expect = "separator";
    }
  }
}

/** Internal exact decoder and migration entry. Both already own the bytes. */
export function parseBytes(bytes, budget) {
  return readJson(bytes, budget);
}

/** Parse UTF-8 JSON with unique decoded names, scalar Unicode and finite numbers. */
export function parseUniqueJson(bytes, { maxDepth = 128, checkScalar } = {}) {
  if (
    !(bytes instanceof Uint8Array) ||
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 1
  ) {
    throw new TypeError("Expected UTF-8 bytes and a positive JSON depth limit");
  }
  return readJson(bytes, undefined, maxDepth, checkScalar);
}
