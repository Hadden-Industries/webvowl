import oracle from "canonicalize";
import { canonicalJsonText } from "../src/jsonCanonicalization.js";
import { jsonBytes, jsonKey } from "../src/canonicalJson.js";

test("RFC 8785 section 3.2.2 uses ECMAScript number and string spellings", () => {
  const value = {
    numbers: [Number("333333333.33333329"), 1e30, 4.5, 2e-3, 1e-27],
    string: '€$\u000f\nA\'B"\\\\"/',
    literals: [null, true, false],
  };
  const expected =
    '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}';
  expect(canonicalJsonText(value)).toBe(expected);
  expect(jsonBytes(value)).toEqual(new TextEncoder().encode(expected));
});

test("sorts unescaped UTF-16 names recursively, preserving array order and normalization", () => {
  const record = Object.assign(Object.create(null), {
    דּ: 7,
    "😀": 6,
    "€": 5,
    ö: 4,
    "\u0080": 3,
    2: 2,
    10: 1,
    "\r": 0,
    ["__proto__"]: "data",
  });
  expect(canonicalJsonText(["é", "e\u0301", record])).toBe(
    '["é","e\u0301",{"\\r":0,"10":1,"2":2,"__proto__":"data","\u0080":3,"ö":4,"€":5,"😀":6,"דּ":7}]',
  );
});

test("handles IEEE 754 boundaries and the decimal/exponential transitions", () => {
  expect(
    canonicalJsonText([
      -0,
      Number.MIN_VALUE,
      Number.MAX_VALUE,
      1e-7,
      1e-6,
      1e20,
      1e21,
    ]),
  ).toBe(
    "[0,5e-324,1.7976931348623157e+308,1e-7,0.000001,100000000000000000000,1e+21]",
  );
});

test("rejects malformed strings and non-JSON primitives at every depth", () => {
  for (const value of [
    Infinity,
    -Infinity,
    NaN,
    "\ud800",
    "\udfff",
    1n,
    undefined,
    Symbol(),
    () => {},
  ]) {
    expect(() => canonicalJsonText(value)).toThrow(TypeError);
    expect(() => canonicalJsonText([{ value }])).toThrow(TypeError);
  }
  expect(() => canonicalJsonText({ "\udc00": true })).toThrow(TypeError);
  expect(jsonKey(undefined)).toBeUndefined();
});

test("allows shared subtrees and rejects cycles", () => {
  const shared = { a: 1 };
  const root = [shared, shared];
  expect(canonicalJsonText(root)).toBe('[{"a":1},{"a":1}]');
  shared.child = root;
  expect(() => canonicalJsonText(root)).toThrow(/cycle/i);
});

test("does not impose a call-stack limit on admitted data", () => {
  const depth = 20000;
  let value = null;
  for (let i = 0; i < depth; i++) {
    value = [value];
  }
  expect(canonicalJsonText(value)).toBe(
    "[".repeat(depth) + "null" + "]".repeat(depth),
  );
});

test("agrees with the independent oracle on seeded trees", () => {
  let seed = 8785;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  const names = ["2", "10", "", "\n", '"', "\\", "α", "😃", "דּ", "e\u0301"];
  const name = () => names[Math.floor(random() * names.length)];
  function tree(depth) {
    if (depth && random() < 0.6) {
      const length = Math.floor(random() * 5);
      return random() < 0.5
        ? Array.from({ length }, () => tree(depth - 1))
        : Object.fromEntries(
            Array.from({ length }, () => [name(), tree(depth - 1)]),
          );
    }
    const number = (random() - 0.5) * 10 ** Math.floor(random() * 616 - 308);
    return [null, true, false, name(), number][Math.floor(random() * 5)];
  }
  for (let i = 0; i < 500; i++) {
    const value = tree(5);
    expect(canonicalJsonText(value)).toBe(oracle(value));
  }
});
