import { encode } from "vowl";
import { fromOwl } from "vowl/owl";
import { assertAdapterRun } from "../conformance/supplemental/owl-mapping/assert-adapter.mjs";
import {
  loadCorpus,
  readPinned,
} from "../conformance/supplemental/owl-mapping/source-v2/catalog.mjs";

const scope = JSON.parse(
  await readPinned({
    path: "supplemental/owl-mapping/source-v2/provenance.json",
    sha256: "f7ef64d2503a926da770febfa5ab3d6819626011bb3630dc631204824ad42b80",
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
