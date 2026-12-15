import { encode } from "vowl";
import { fromOwl } from "vowl/owl";
import { assertAdapterRun } from "../conformance/supplemental/owl-mapping/assert-adapter.mjs";
import {
  loadCorpus,
  readPinned,
} from "../conformance/supplemental/owl-mapping/source-v2/catalog-npm-layout.mjs";

const scope = JSON.parse(
  await readPinned({
    path: "supplemental/owl-mapping/source-v2/provenance-portable.json",
    sha256: "b69dc12489022356c2fd3c49e54b4fabda57db16b29f7d17a42a39593d0f02c6",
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
