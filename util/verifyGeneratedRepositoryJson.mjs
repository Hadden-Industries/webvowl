// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  openJsonSourceSession,
  resolveJsonQualityPolicy,
  resolveJsonSourceContract,
} from "@hadden-industries/json-quality";

import { inventoryPublicFiles } from "../packages/static-site-build/candidate-files.mjs";
import { verifyGeneratedAssetManifest } from "./generatedAssetCleanup.mjs";
import { openRepositoryJsonSession } from "./runRepositoryJsonQuality.mjs";

/** Require one observation per inventory-declared JSON path and a completed
 * repository check. Other physical and generated sources remain in the check.
 */
export async function verifyBundledJsonCoverage(
  events,
  expectedPaths,
  reportFinding = () => {},
) {
  const observed = new Map([...expectedPaths].map((path) => [path, false]));
  let terminal;
  for await (const event of events) {
    if (event.type === "finding") {
      reportFinding(event);
    } else if (event.type === "execution-terminal") {
      terminal = event;
    } else if (event.type === "source" && observed.has(event.path)) {
      if (observed.get(event.path)) {
        throw new Error("Duplicate bundled JSON member: " + event.path);
      }
      observed.set(event.path, true);
    }
  }
  if (!terminal) {
    throw new Error("JSON Quality repository check did not complete.");
  }
  if (terminal.contractSatisfied !== true) {
    throw new Error("JSON Quality repository contract failed.");
  }
  for (const [path, seen] of observed) {
    if (!seen) throw new Error("Missing bundled JSON member: " + path);
  }
  return observed.size;
}

function reportFinding({ path, line, column, ruleId, messageId }) {
  console.error("%j:%s:%s %s/%s", path, line, column, ruleId, messageId);
}

async function checkGeneratedSource(session, bytes, contract) {
  let terminal;
  for await (const event of session.check(
    {
      async *open() {
        yield bytes;
      },
    },
    { ...contract, allowSourceRewrites: false },
  )) {
    if (event.type === "finding") reportFinding(event);
    if (event.type === "terminal") terminal = event;
  }
  if (terminal?.contractSatisfied !== true) {
    throw new Error(`JSON Quality contract failed for ${contract.path}.`);
  }
}

async function releaseMembers(root, manifest) {
  if (
    manifest.schemaVersion !== 1 ||
    typeof manifest.siteId !== "string" ||
    !manifest.siteId
  ) {
    throw new Error("Expected a version 1 static site release manifest.");
  }
  const observed = await inventoryPublicFiles(root, manifest.files);
  for (const [index, file] of observed.entries()) {
    const declared = manifest.files[index];
    if (
      file.path !== declared.path ||
      file.size !== declared.size ||
      file.sha256 !== declared.sha256
    ) {
      throw new Error(`Public file differs from its manifest: ${file.path}`);
    }
  }
  return observed;
}

function viteMembers(root, bytes) {
  const manifest = verifyGeneratedAssetManifest(root, bytes);
  return manifest.files.map((path) => ({
    path,
    sha256: manifest.hashes[path],
  }));
}

async function verifyGeneratedJson(publicRoot, manifestPath, sealed) {
  const root = resolve(publicRoot);
  const file = resolve(manifestPath);
  const manifestLocation = relative(root, file);
  if (
    sealed &&
    manifestLocation !== ".." &&
    !manifestLocation.startsWith(".." + sep) &&
    !isAbsolute(manifestLocation)
  ) {
    throw new Error("The release manifest must be outside the public root.");
  }
  if (!(await lstat(file)).isFile() || (await realpath(file)) !== file) {
    throw new Error(`Expected an unlinked generated manifest: ${file}`);
  }
  const bytes = await readFile(file);
  const session = await openJsonSourceSession();
  try {
    await checkGeneratedSource(session, bytes, {
      path: basename(file),
      formatContract: sealed ? "producer-json-indent" : "prettier-json",
    });
    const members = sealed
      ? await releaseMembers(root, JSON.parse(bytes.toString("utf8")))
      : viteMembers(root, bytes);
    if (!members.some(({ path }) => path === "data/new_ontology.json")) {
      throw new Error(
        "Missing required generated JSON: data/new_ontology.json",
      );
    }
    const policy = resolveJsonQualityPolicy(
      JSON.parse(
        await readFile(
          new URL("../.json-quality.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    for (const { path, sha256 } of members) {
      if (!path.endsWith(".json")) continue;
      const source = await readFile(join(root, path));
      if (createHash("sha256").update(source).digest("hex") !== sha256) {
        throw new Error(`Generated JSON differs from its manifest: ${path}`);
      }
      const { formatContract, normalization, allowEmptyKeys } =
        resolveJsonSourceContract(`deploy/${path}`, policy);
      await checkGeneratedSource(session, source, {
        path,
        formatContract,
        normalization,
        ...(allowEmptyKeys ? { allowEmptyKeys } : {}),
      });
    }
  } finally {
    await session.close();
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const { values } = parseArgs({
    options: {
      "public-root": { type: "string" },
      "release-public-root": { type: "string" },
      "release-manifest": { type: "string" },
      "vite-manifest": { type: "string" },
    },
  });
  const {
    "public-root": root,
    "release-public-root": releaseRoot,
    "release-manifest": release,
    "vite-manifest": vite,
  } = values;
  const paired = Boolean(vite && release);
  if (
    !root ||
    (!vite && !release) ||
    (paired ? !releaseRoot : releaseRoot !== undefined)
  ) {
    throw new Error(
      [
        "Usage: node util/verifyGeneratedRepositoryJson.mjs --public-root <directory> (--release-manifest <file> | --vite-manifest <file>)",
        "   or: node util/verifyGeneratedRepositoryJson.mjs --public-root <vite-directory> --vite-manifest <file> --release-public-root <release-directory> --release-manifest <file>",
      ].join("\n"),
    );
  }
  if (vite) await verifyGeneratedJson(root, vite, false);
  if (release) await verifyGeneratedJson(releaseRoot ?? root, release, true);

  const corpus = new URL("../packages/vowl/conformance/", import.meta.url);
  const inventory = JSON.parse(
    await readFile(new URL("storage-inventory.json", corpus), "utf8"),
  );
  const expectedPaths = inventory.artifacts
    .filter(({ path }) => path.endsWith(".json"))
    .map(({ path }) => "packages/vowl/conformance/" + path);
  const session = await openRepositoryJsonSession();
  let checked;
  try {
    checked = await verifyBundledJsonCoverage(
      session.check(),
      expectedPaths,
      reportFinding,
    );
  } finally {
    await session.close();
  }
  console.log(
    "JSON Quality repository contract satisfied, including generated outputs and %d bundled JSON members.",
    checked,
  );
}
