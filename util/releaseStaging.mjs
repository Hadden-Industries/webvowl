import { createHash } from "node:crypto";
import { constants, createWriteStream, lstatSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { sameFileVersion } from "./dependency-graph.mjs";
import {
  inspectGeneratedAsset,
  PRODUCTION_BUILD_REQUIRED,
  readProductionOutput,
} from "./generatedAssetCleanup.mjs";
import { matchesReleaseSource } from "./releaseSource.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const sourceFlags =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

function sourceFile(outputDirectory, name) {
  const path = inspectGeneratedAsset(outputDirectory, name);
  if (!path) throw new Error(`Missing production asset: ${name}`);
  const version = lstatSync(path, { bigint: true });
  if (!version.isFile())
    throw new Error(`Production asset is not a regular file: ${name}`);
  return { path, version };
}

async function captureAsset(outputDirectory, directory, name, sha256, signal) {
  const { path, version } = sourceFile(outputDirectory, name);
  const destination = join(directory, name);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const input = await open(path, sourceFlags);
  const hash = createHash("sha256");
  let size = 0;

  function changed() {
    return new Error(
      `Production asset changed or failed ownership verification: ${name}`,
    );
  }

  try {
    // Checking the open handle and pathname together catches a replaced leaf or parent.
    if (
      !sameFileVersion(await input.stat({ bigint: true }), version) ||
      !sameFileVersion(sourceFile(outputDirectory, name).version, version)
    )
      throw changed();
    await pipeline(
      input.createReadStream({ autoClose: false }),
      async function* measure(chunks) {
        for await (const chunk of chunks) {
          size += chunk.byteLength;
          if (size > version.size) throw changed();
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      { signal },
    );
    if (
      BigInt(size) !== version.size ||
      hash.digest("hex") !== sha256 ||
      !sameFileVersion(await input.stat({ bigint: true }), version)
    )
      throw changed();
    if (name === "index.html" && size === 0)
      throw new Error(
        "Verified production build has an empty index.html entry",
      );
    return { entry: Object.freeze({ name, size, sha256 }), version };
  } finally {
    await input.close();
  }
}

/**
 * Capture the current verified build into a private directory containing only public
 * files. The caller owns its lifetime and must wait for consumers before cleanup.
 */
export async function createReleaseStage(
  repository,
  { stagingParent = tmpdir(), signal } = {},
) {
  signal?.throwIfAborted();
  const build = readProductionOutput(repository);
  const {
    outputDirectory,
    manifest,
    sourceRevision,
    sourceInputSha256,
    compilerInputSha256,
    manifestSha256,
  } = build;
  function assertApplicable() {
    if (
      !matchesReleaseSource(
        dirname(outputDirectory),
        sourceRevision,
        sourceInputSha256,
      )
    )
      throw new Error(`Source or build changed. ${PRODUCTION_BUILD_REQUIRED}`);
    build.assertCurrent();
  }
  assertApplicable();
  const parent = realpathSync(stagingParent);
  const fromDeploy = relative(outputDirectory, parent);
  if (
    !isAbsolute(fromDeploy) &&
    fromDeploy !== ".." &&
    !fromDeploy.startsWith(`..${sep}`)
  )
    throw new Error("Release staging must be outside the deploy directory");
  const directory = await mkdtemp(join(parent, "webvowl-release-"));
  const files = [];
  const cleanup = () => rm(directory, { recursive: true, force: true });

  try {
    for (const name of manifest.files) {
      signal?.throwIfAborted();
      files.push(
        await captureAsset(
          outputDirectory,
          directory,
          name,
          manifest.hashes[name],
          signal,
        ),
      );
    }
    signal?.throwIfAborted();
    function assertCurrent() {
      for (const {
        entry: { name },
        version,
      } of files) {
        if (
          !sameFileVersion(sourceFile(outputDirectory, name).version, version)
        )
          throw new Error(`Production asset changed after staging: ${name}`);
      }
      assertApplicable();
    }
    assertCurrent();
    const entries = Object.freeze(files.map(({ entry }) => entry));
    return Object.freeze({
      directory,
      entries,
      sourceRevision,
      sourceInputSha256,
      compilerInputSha256,
      manifestSha256,
      assertCurrent,
      cleanup,
    });
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// The upload wrapper supplies an owned temporary parent and retains it through readback.
async function main() {
  const { values } = parseArgs({
    options: {
      "stage-parent": { type: "string" },
      repository: { type: "string" },
    },
  });
  if (!values["stage-parent"])
    throw new Error("Provide an owned --stage-parent directory");
  const repository = resolve(
    values.repository ?? resolve(dirname(scriptPath), ".."),
  );
  const {
    directory,
    entries,
    sourceRevision,
    sourceInputSha256,
    compilerInputSha256,
    manifestSha256,
  } = await createReleaseStage(repository, {
    stagingParent: values["stage-parent"],
  });
  console.log(
    JSON.stringify({
      directory,
      entries,
      sourceRevision,
      sourceInputSha256,
      compilerInputSha256,
      manifestSha256,
    }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
