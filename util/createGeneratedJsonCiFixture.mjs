// SPDX-License-Identifier: AGPL-3.0-only
import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import process from "node:process";

import { inventoryPublicFiles } from "../packages/static-site-build/candidate-files.mjs";
import { verifyGeneratedAssetManifest } from "./generatedAssetCleanup.mjs";

const [publicRoot, viteManifest, outputDirectory, ...extra] =
  process.argv.slice(2);
if (!publicRoot || !viteManifest || !outputDirectory || extra.length) {
  throw new Error(
    "Usage: node util/createGeneratedJsonCiFixture.mjs <vite-public-root> <vite-manifest> <new-fixture-directory>",
  );
}

const source = await realpath(publicRoot);
const output = resolve(outputDirectory);
const parent = await realpath(dirname(output));
const target = join(parent, basename(output));
const destination = relative(source, target);
if (
  destination !== ".." &&
  !destination.startsWith(".." + sep) &&
  !isAbsolute(destination)
) {
  throw new Error(
    "The CI fixture directory must be outside the Vite public root.",
  );
}
const ownership = verifyGeneratedAssetManifest(
  source,
  await readFile(viteManifest),
);
const declarations = ownership.files.map((path) => {
  if (/^\.vite(?:\/|$)/iu.test(path)) {
    throw new Error(
      `The Vite inventory declares private build metadata: ${path}`,
    );
  }
  return {
    path,
    contentType: path.endsWith(".json")
      ? "application/json"
      : "application/octet-stream",
    contentEncoding: null,
    contentDisposition: "inline",
    cacheClass: "revalidate",
    references: [],
  };
});

await mkdir(target, { mode: 0o700 });
const dist = join(target, "dist");
await mkdir(dist);
for (const { path } of declarations) {
  const file = join(dist, path);
  await mkdir(dirname(file), { recursive: true });
  await copyFile(join(source, path), file, constants.COPYFILE_EXCL);
}
const files = await inventoryPublicFiles(dist, declarations);
for (const { path, sha256 } of files) {
  if (sha256 !== ownership.hashes[path]) {
    throw new Error(
      `Copied CI fixture member differs from the Vite inventory: ${path}`,
    );
  }
}

// This unsigned fixture exercises the manifest reader without release authority.
await writeFile(
  join(target, "release-manifest.json"),
  JSON.stringify(
    { schemaVersion: 1, siteId: "webvowl-ci-fixture", files },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
