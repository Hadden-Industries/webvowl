// SPDX-License-Identifier: AGPL-3.0-only
// Versioned verifier correction: npm may hoist the unchanged canonicalize
// library out of packages/vowl/node_modules. Resolve it through Node module
// resolution with every historical hash and byte length, and leave the
// earlier verifiers and their receipts unchanged.
import process from "node:process";
import { loadCorpus, readPinned } from "./catalog-npm-layout.mjs";
import { json, localPin, pin } from "../support.mjs";

const predecessor = {
  path: "supplemental/owl-mapping/source-v2/provenance-portable.json",
  sha256: "b69dc12489022356c2fd3c49e54b4fabda57db16b29f7d17a42a39593d0f02c6",
};
const prior = JSON.parse(await readPinned(predecessor));
const corpus = await loadCorpus();
const artifacts = [
  predecessor,
  ...prior.artifacts,
  ...(await Promise.all(
    ["source-v2/catalog-npm-layout.mjs", "source-v2/verify-npm-layout.mjs"].map(
      localPin,
    ),
  )),
];
for (const reference of artifacts) await readPinned(reference);
const receipt = await pin(
  "source-v2/provenance-npm-layout.json",
  json({
    format:
      "independent-canonical-vowl-owl-source-revision-npm-layout-loader-v2",
    predecessor,
    reason:
      "verify.mjs and verify-portable.mjs read the pinned canonicalize package metadata and entry point at the historical install path packages/vowl/node_modules/canonicalize. npm now hoists that unchanged library, so both stopped before any check on a clean install. This version reads those two files through Node module resolution, as catalog-npm-layout.mjs already does for the corpus test, and still requires their recorded SHA-256 and byte lengths. Every other value, reference, before/after byte reconstruction and historical pin check is unchanged, and the earlier loaders, verifiers and receipts remain frozen.",
    counts: { ...prior.counts, totalPublicRuns: corpus.runs.length },
    artifacts,
  }),
);
console.log(
  JSON.stringify(
    {
      scope: receipt,
      artifacts: artifacts.length,
      writes: process.argv.includes("--write-new") ? "new-only" : "none",
    },
    null,
    2,
  ),
);
