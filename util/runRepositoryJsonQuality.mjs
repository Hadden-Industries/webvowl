// SPDX-License-Identifier: AGPL-3.0-only
/** WebVOWL owns corpus storage; the installed
 * public engine owns JSON analysis, CLI handling and guarded source repair.
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  openJsonRepositorySession,
  runJsonQualityCli,
} from "@hadden-industries/json-quality";
import { capturedCorpusJson } from "../packages/vowl/scripts/captured-corpus-json.mjs";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

const logicalProviders = () => [
  {
    definition: {
      id: "canonical-vowl-corpus",
      minimumDocuments: 5851,
      containerPaths: [
        "packages/vowl/conformance/storage-inventory.json",
        "packages/vowl/conformance/bundles/*.json",
      ],
    },
    inventory: capturedCorpusJson,
  },
];

/** Fixed repository operation with additive corpus obligations. */
export function openRepositoryJsonSession(options = {}) {
  return openJsonRepositorySession({
    ...options,
    root: repositoryRoot,
    logicalProviders: logicalProviders(),
  });
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  process.exitCode = await runJsonQualityCli(process.argv.slice(2), () => ({
    root: repositoryRoot,
    logicalProviders: logicalProviders(),
  }));
}
