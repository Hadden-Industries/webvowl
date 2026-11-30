import { execFile, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, renameSync } from "node:fs";
import { open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import { ZipArchive } from "archiver";

import { createReleaseStage } from "./releaseStaging.mjs";
import { runRepositoryPython } from "./runRepositoryPython.mjs";

const execFileAsync = promisify(execFile);
const pythonLauncher = fileURLToPath(
  new URL("./runRepositoryPython.mjs", import.meta.url),
);
const pythonVerifier = fileURLToPath(
  new URL("./verify_release_zip.py", import.meta.url),
);
const archiveDate = new Date("1980-01-01T00:00:00Z");

/** Preserve the download filename convention for the selected branch and revision. */
export const buildArchiveName = (branch, shortSha) => {
  const sanitizedBranch = branch.replaceAll(/[\\/]/gu, "-");
  return `webvowl-${sanitizedBranch}-${shortSha}.zip`;
};

async function appendEntries(archive, stage, signal) {
  for (const { name } of stage.entries) {
    signal.throwIfAborted();
    const source = createReadStream(join(stage.directory, name));
    const closed = new Promise((resolve) => source.once("close", resolve));
    source.on("error", (error) => archive.destroy(error));
    const appended = once(archive, "entry", { signal });
    try {
      archive.append(source, { name: `webvowl/${name}`, date: archiveDate });
      // Archiver starts consuming streams passed to append. Keep one input open.
      await appended;
    } finally {
      source.destroy();
      await closed;
    }
  }
}

async function writeArchive(file, stage, signal) {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const output = file.createWriteStream();
  const closed = new Promise((resolve) => output.once("close", resolve));
  const stop = new AbortController();
  const active = signal ? AbortSignal.any([stop.signal, signal]) : stop.signal;
  archive.on("warning", (error) => archive.destroy(error));
  const written = pipeline(archive, output, { signal: active });
  const appended = appendEntries(archive, stage, active);
  try {
    await Promise.all([appended.then(() => archive.finalize()), written]);
  } catch (error) {
    stop.abort(error);
    archive.abort();
    output.destroy();
    await appended.catch(() => {});
    throw signal?.aborted ? signal.reason : error;
  } finally {
    await closed;
  }
  return archive.pointer();
}

function requirePythonReadback() {
  try {
    if (
      runRepositoryPython(["-I", "-c", "import hashlib, zipfile, zlib"]) !== 0
    )
      throw new Error("Python ZIP support is unavailable");
  } catch (error) {
    throw new Error(
      "ZIP readback requires the repository Python environment. Run npm run setup:development.",
      { cause: error },
    );
  }
}

function verifyArchive(path, entries) {
  const result = spawnSync(
    process.execPath,
    [pythonLauncher, "-I", pythonVerifier, path],
    { input: JSON.stringify(entries), encoding: "utf8", windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const reason = result.stderr?.trim() || result.signal || result.status;
    throw new Error(`ZIP readback failed: ${reason}`);
  }
}

/** Read human-facing Git labels for a revision already selected by the build. */
export const readGitMetadata = async (repository, revision = "HEAD") => {
  const options = { cwd: repository, encoding: "utf8" };
  const [branchResult, shortShaResult] = await Promise.all([
    execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], options),
    execFileAsync(
      "git",
      ["rev-parse", "--short", "--verify", revision],
      options,
    ),
  ]);

  return {
    branch: branchResult.stdout.trim(),
    shortSha: shortShaResult.stdout.trim(),
  };
};

/** Publish only an independently verified ZIP of the current production build. */
export const createProjectArchive = async (repository, { signal } = {}) => {
  const stage = await createReleaseStage(repository, { signal });
  try {
    requirePythonReadback();
    const { branch, shortSha } = await readGitMetadata(
      repository,
      stage.sourceRevision,
    );
    const archiveName = buildArchiveName(branch, shortSha);
    const outputPath = resolve(repository, archiveName);
    const temporaryPath = join(
      dirname(outputPath),
      `webvowl-${randomUUID()}.pending.zip`,
    );
    const file = await open(temporaryPath, "wx", 0o600);
    let published = false;
    try {
      const byteCount = await writeArchive(file, stage, signal);
      signal?.throwIfAborted();
      verifyArchive(temporaryPath, stage.entries);
      stage.assertCurrent();
      // Native replacement preserves the previous archive until the verified file is ready.
      renameSync(temporaryPath, outputPath);
      published = true;
      return { archiveName, byteCount, outputPath };
    } finally {
      await file.close();
      if (!published) await rm(temporaryPath, { force: true });
    }
  } finally {
    await stage.cleanup();
  }
};

const scriptPath = fileURLToPath(import.meta.url);

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const repository = resolve(dirname(scriptPath), "..");
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("ZIP creation interrupted"));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  createProjectArchive(repository, { signal: cancellation.signal })
    .then(({ archiveName, byteCount }) => {
      console.log(
        `Archive created successfully: ${archiveName} (${byteCount} total bytes)`,
      );
    })
    .catch((error) => {
      console.error("Error creating zip archive:", error.message);
      process.exitCode = 1;
    })
    .finally(() => {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
    });
}
