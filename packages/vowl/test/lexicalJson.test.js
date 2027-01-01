import { parseUniqueJson } from "vowl/json";
import { parseBytes } from "../src/lexicalJson.js";
import { ResourceBudget } from "../src/resourceBudget.js";

const encode = (text) => new TextEncoder().encode(text);

function read(text, limits) {
  const budget = new ResourceBudget({ limits }, performance.now());
  try {
    return parseBytes(encode(text), budget);
  } finally {
    budget.dispose();
  }
}

test.each([
  ["[]{}", 2],
  ["[1,]", 3],
  ['{"a":0,}', 7],
  ['{"a" 0}', 5],
  ["[true false]", 6],
  ["[nulL]", 4],
  ["[00]", 2],
  ["[1.]", 3],
  ["[-.5]", 2],
  ["[1e+]", 4],
  ['["é😀",!]', 10],
  ['"\\u000g"', 6],
  ['"\\', 2],
  ["[-0", 3],
  ["[1e999}", 6],
  ["\u00a0null", 0],
])("grammar reports the first offending byte for %j", (text, byteOffset) => {
  expect(() => read(text)).toThrow(
    expect.objectContaining({ code: "JSON_SYNTAX", details: { byteOffset } }),
  );
});

test("duplicate names compare decoded text and report the escaped JSON pointer", () => {
  const prefix = '{"é":[{"a/b~":0,';
  expect(() => read(prefix + '"a\\/b\\u007e":1}]}')).toThrow(
    expect.objectContaining({
      code: "JSON_DUPLICATE_MEMBER",
      pointer: "/é/0/a~1b~0",
      details: { byteOffset: encode(prefix).length },
    }),
  );
});

test("invalid UTF-8 takes precedence over a BOM and syntax errors", () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x5d, 0xf0, 0x9f]);
  expect(() => parseUniqueJson(bytes)).toThrow(
    expect.objectContaining({ code: "JSON_INVALID_UTF8" }),
  );
});

test("escaped and raw characters have identical UTF-8 charges across a block boundary", () => {
  const prefix = "a".repeat(1022);
  const expected = prefix + "😀é\uFEFF";
  const length = encode(expected).length;
  for (const suffix of ["😀é\uFEFF", "\\ud83d\\ude00\\u00e9\\ufeff"]) {
    const text = '"' + prefix + suffix + '"';
    expect(read(text, { stringBytes: length })).toBe(expected);
    expect(() => read(text, { totalStringBytes: length - 1 })).toThrow(
      expect.objectContaining({
        code: "MODEL_RESOURCE_LIMIT",
        details: {
          limit: "totalStringBytes",
          maximum: length - 1,
          actual: length,
        },
      }),
    );
  }
});

test("deep arrays use the explicit stack when the caller lifts the depth limit", () => {
  const depth = 4000;
  const text = "[".repeat(depth) + "null" + "]".repeat(depth);
  let value = read(text, { depth: Infinity });
  for (let i = 0; i < depth; i++) {
    value = value[0];
  }
  expect(value).toBeNull();
});

test.each([
  '"' + "x".repeat(4096) + '"',
  "1".repeat(4096),
  " ".repeat(4096) + "0",
])(
  "long lexical runs observe cancellation within the visit allowance",
  (text) => {
    const abort = new AbortController();
    const budget = new ResourceBudget(
      { signal: abort.signal },
      performance.now(),
    );
    const poll = budget.poll.bind(budget);
    let visits = 0;
    budget.poll = () => {
      if (++visits === 1) {
        abort.abort();
      }
      poll();
    };
    try {
      expect(() => parseBytes(encode(text), budget)).toThrow(
        expect.objectContaining({ code: "ABORTED" }),
      );
      expect(visits).toBeLessThanOrEqual(1024);
    } finally {
      budget.dispose();
    }
  },
);
