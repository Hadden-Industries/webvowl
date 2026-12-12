import { readFileSync } from "node:fs";
import { parse, stringify } from "bcp-47";
import { canonicalize, decode, encode, profiles } from "vowl";
import { normalizeLanguageTag } from "../src/languageTag.js";

// The previous VOWL contract, with patched bcp-47 as a test-only oracle.
function referenceTag(tag) {
  if (!/^[A-Za-z0-9-]+$/.test(tag)) {
    return undefined;
  }
  let problem = false;
  const parsed = parse(tag, {
    normalize: false,
    onmessage: () => {
      problem = true;
    },
  });
  return !problem && stringify(parsed).toLowerCase() === tag.toLowerCase()
    ? tag.toLowerCase()
    : undefined;
}

test("language tags match the previous contract across seeded subtag combinations", () => {
  let seed = 5646;
  function pick(values) {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return values[Math.floor((seed / 2 ** 32) * values.length)];
  }
  const starts = [
    "aa",
    "aaa",
    "aaaa",
    "aaaaa",
    "x",
    "en",
    "en-us",
    "en-aaa",
    "en-Abcd",
    "en-x",
    "en-a-foo",
    "en-123",
    "aa-abc-def-ghi",
  ];
  const parts = [
    "aaa",
    "AB",
    "123",
    "abcde",
    "ABCde",
    "1901",
    "0",
    "A",
    "x",
    "abc12345",
    "abcd",
    "0abcd",
    "u",
    "foo",
    "a",
    "A1",
    "xx",
    "xxx",
    "10",
    "abcde1234",
    "1abc",
    "a123",
    "",
  ];
  const budget = { poll() {} };
  const mismatches = [];
  for (let i = 0; i < 10000; i++) {
    const tail = Array.from({ length: pick([1, 2, 3, 4, 5, 6]) }, () =>
      pick(parts),
    );
    const tag = [pick(starts), ...tail].join("-");
    const expected = referenceTag(tag);
    const actual = normalizeLanguageTag(tag, budget);
    if (expected !== actual) {
      mismatches.push({ tag, expected, actual });
    }
  }
  expect(mismatches).toEqual([]);
});

test("grandfathered tags preserve their spelling apart from ASCII case", () => {
  const tags = [
    "en-GB-oed",
    "i-ami",
    "i-bnn",
    "i-default",
    "i-enochian",
    "i-hak",
    "i-klingon",
    "i-lux",
    "i-mingo",
    "i-navajo",
    "i-pwn",
    "i-tao",
    "i-tay",
    "i-tsu",
    "sgn-BE-FR",
    "sgn-BE-NL",
    "sgn-CH-DE",
    "art-lojban",
    "cel-gaulish",
    "no-bok",
    "no-nyn",
    "zh-guoyu",
    "zh-hakka",
    "zh-min",
    "zh-min-nan",
    "zh-xiang",
  ];
  for (const tag of tags) {
    const upper = tag.toUpperCase();
    expect(referenceTag(upper)).toBe(tag.toLowerCase());
    expect(normalizeLanguageTag(upper, { poll() {} })).toBe(tag.toLowerCase());
  }
});

test("long private-use and variant sequences poll for cancellation", () => {
  for (const tag of [
    "x" + "-a".repeat(4096),
    "en-" +
      Array.from({ length: 4096 }, (_, i) => String(i).padStart(5, "0")).join(
        "-",
      ),
  ]) {
    let visits = 0;
    expect(() =>
      normalizeLanguageTag(tag, {
        poll() {
          if (++visits === 1024) {
            throw new Error("cancelled");
          }
        },
      }),
    ).toThrow("cancelled");
  }
});

const source = () =>
  JSON.parse(
    readFileSync(
      new URL(
        "../conformance/vectors/annotated-class/source.json",
        import.meta.url,
      ),
    ),
  );
const options = { profile: profiles.structuralContent };
const text = (document) => new TextDecoder().decode(encode(document));

test.each([
  "EN-gb",
  "x-private",
  "en-x-example",
  "en-u-ca-gregory",
  "en-Latn-419-abcde-0-ab-A-Foo-X-a-a",
  "de-CH-1901",
  "sl-rozaj-biske-1994",
  "i-klingon",
  "en-GB-oed",
  "zh-min-nan",
])("VOWL preserves valid tag %s", async (language) => {
  expect(referenceTag(language)).toBe(language.toLowerCase());
  const model = source();
  model.structural.constructs[0].value.language = language;
  model.structural.constructs[1].assertion.value.language = language;
  const document = await canonicalize(model, options);
  expect(text(document)).toContain(`"language":"${language.toLowerCase()}"`);
  expect(encode(await decode(encode(document)))).toEqual(encode(document));
});

test.each(["x", "en-x", "EN-x", "de-1901-x", "en-u-ca-gregory-x"])(
  "empty private-use suffix %s fails lossless validation",
  async (language) => {
    expect(referenceTag(language)).toBeUndefined();
    const model = source();
    model.structural.constructs[0].value.language = language;
    await expect(canonicalize(model, options)).rejects.toMatchObject({
      code: "LANGUAGE_TAG_INVALID",
    });
  },
);

test.each([
  "en-a-foo-A-bar",
  "de-1901-1901",
  "de-ABCDE-abcde",
  "en_Us",
  "en-K",
  "i-Klingon",
  "en-abcde\n",
  "en-abc-def-ghi-jkl",
])("rejects malformed RFC5646 tag %s", async (language) => {
  const model = source();
  model.structural.constructs[0].value.language = language;
  await expect(canonicalize(model, options)).rejects.toMatchObject({
    code: "LANGUAGE_TAG_INVALID",
  });
});

test("ASCII tag normalization is idempotent and does not change lexical text", async () => {
  const model = source();
  model.structural.constructs[0].value.language = "EN-gb";
  model.structural.constructs[1].assertion.value.language = "eN-GB";
  const expected = await canonicalize(source(), options);
  expect(encode(await canonicalize(model, options))).toEqual(encode(expected));
  model.structural.constructs[0].value.lexical = "Colo\u0075r\u0301";
  model.structural.constructs[1].assertion.value.lexical = "Colo\u0075r\u0301";
  expect(text(await canonicalize(model, options))).not.toEqual(text(expected));
});

test("IRI spelling and complete-member UTF-8 ordering preserve the declared identity", async () => {
  const model = source();
  // U+F900 is an allowed BMP ucschar; private-use U+E000 is forbidden in an IRI path.
  model.structural.ontology.imports = [
    "urn:\ud800\udc00",
    "urn:\uf900",
    "urn:%41",
    "urn:A",
  ];
  const doc = await canonicalize(model, options);
  expect(doc.structural.ontology.imports).toEqual([
    "urn:%41",
    "urn:A",
    "urn:\uf900",
    "urn:\ud800\udc00",
  ]);
});

test("boxed literal controls and supplementary Unicode round-trip through actual RDF/JCS", async () => {
  const model = source();
  model.structural.constructs[1].annotations[0].value.lexical =
    "a\u0000\b\f\n\r\t😀𝄞";
  const doc = await canonicalize(model, options);
  expect(encode(await decode(encode(doc)))).toEqual(encode(doc));
  const escaped = text(doc).replaceAll("😀", "\\ud83d\\ude00");
  await expect(decode(new TextEncoder().encode(escaped))).rejects.toMatchObject(
    { code: "NON_CANONICAL_BYTES" },
  );
});

test("source-set duplicate checks follow case normalization, but chains keep repetition", async () => {
  const model = source();
  const annotation = {
    predicate: "https://example.org/o#note",
    value: { kind: "language", lexical: "x", language: "en" },
    annotations: [],
  };
  model.structural.ontology.annotations.push(annotation, {
    ...annotation,
    value: { ...annotation.value, language: "EN" },
  });
  await expect(canonicalize(model, options)).rejects.toMatchObject({
    code: "SOURCE_DUPLICATE_SET_MEMBER",
  });
});

test("safe snapshots copy shared values and reject non-data shapes without invoking serialization", async () => {
  const model = source();
  const baseline = await canonicalize(model, options);
  model.structural.constructs[1].assertion.value =
    model.structural.constructs[0].value;
  expect(encode(await canonicalize(model, options))).toEqual(encode(baseline));
  let invoked = false;
  model.structural.subjects[0].toJSON = () => {
    invoked = true;
    return {};
  };
  await expect(canonicalize(model, options)).rejects.toMatchObject({
    code: "SOURCE_UNSAFE_VALUE",
  });
  expect(invoked).toBe(false);
  const sparse = source();
  delete sparse.structural.roles[0];
  await expect(canonicalize(sparse, options)).rejects.toMatchObject({
    code: "SOURCE_UNSAFE_VALUE",
  });
  const symbol = source();
  symbol[Symbol("private")] = true;
  await expect(canonicalize(symbol, options)).rejects.toMatchObject({
    code: "SOURCE_UNSAFE_VALUE",
  });
});

test("partial lexical chunks preserve astral characters and stop oversized decoded strings", async () => {
  const model = source();
  model.structural.constructs[1].annotations[0].value.lexical =
    "x".repeat(1023) + "😀".repeat(300) + "𝄞";
  const doc = await canonicalize(model, options);
  expect(encode(await decode(encode(doc)))).toEqual(encode(doc));
  await expect(
    decode(encode(doc), { limits: { stringBytes: 1100 } }),
  ).rejects.toMatchObject({
    code: "MODEL_RESOURCE_LIMIT",
    details: { limit: "stringBytes" },
  });
});
