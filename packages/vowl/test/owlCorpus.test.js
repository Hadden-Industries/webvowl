import { encode } from "vowl";
import { fromOwl } from "vowl/owl";
import { assertAdapterRun } from "../conformance/supplemental/owl-mapping/assert-adapter.mjs";
import {
  loadCorpus,
  readPinned,
} from "../conformance/supplemental/owl-mapping/source-v2/catalog-npm-layout.mjs";

const scope = JSON.parse(
  await readPinned({
    path: "supplemental/owl-mapping/source-v2/provenance-npm-layout.json",
    sha256: "ecc7e27a0c0652557fe6d24cb3835046c373daa6ff25301361b37d2d9802996f",
  }),
);
const corpus = await loadCorpus();

test("the independently frozen OWL corpus retains all recorded identities", async () => {
  for (const reference of scope.artifacts) {
    await readPinned(reference);
  }
  expect(corpus.vectors).toHaveLength(28);
  expect(corpus.runs).toHaveLength(68);
});

test.each(corpus.runs)(
  "independent OWL source mapping: $id",
  async ({ vector, run }) => {
    await assertAdapterRun({ fromOwl, encode }, vector, run);
  },
);
