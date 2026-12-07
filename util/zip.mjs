import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createReadStream, lstatSync, renameSync } from "node:fs";
import { open, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { setImmediate as waitForSignal } from "node:timers/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import { ZipArchive } from "archiver";

import { sameFileVersion } from "./dependency-graph.mjs";
import { createReleaseStage } from "./releaseStaging.mjs";
import {
  repositoryPythonExecutable,
  runRepositoryPython,
} from "./runRepositoryPython.mjs";

const execFileAsync = promisify(execFile);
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
    return repositoryPythonExecutable();
  } catch (error) {
    throw new Error(
      "ZIP readback requires the repository Python environment. Run npm run setup:development.",
      { cause: error },
    );
  }
}

async function verifyArchive(python, path, entries, signal) {
  const child = spawn(
    python,
    ["-B", "-X", "utf8", "-I", pythonVerifier, path],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, signal },
  );
  let processError;
  let inputError;
  let diagnostic = "";
  let output = "";
  child.on("error", (error) => {
    processError = error;
  });
  child.stdin.on("error", (error) => {
    inputError = error;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(0, 2048);
  });
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output = (output + chunk).slice(0, 128);
  });
  const closed = new Promise((resolve) => {
    child.once("close", (status, termination) =>
      resolve({ status, termination }),
    );
  });
  child.stdin.end(JSON.stringify(entries));
  // Wait for Python to close the archive even when cancellation kills it.
  const { status, termination } = await closed;
  signal?.throwIfAborted();
  if (processError) throw processError;
  if (status !== 0 || inputError) {
    const reason =
      diagnostic.trim() || termination || inputError?.message || status;
    throw new Error(`ZIP readback failed: ${reason}`);
  }
  const archiveSha256 = output.trim();
  if (!/^[a-f0-9]{64}$/u.test(archiveSha256))
    throw new Error(
      "Independent ZIP readback did not return an archive SHA-256",
    );
  return archiveSha256;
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

/** Write and independently read back a ZIP before replacing its destination. */
export async function writeVerifiedArchive(
  outputPath,
  stage,
  { python = requirePythonReadback(), signal, approve } = {},
) {
  const temporaryPath = join(
    dirname(outputPath),
    `webvowl-${randomUUID()}.pending.zip`,
  );
  const file = await open(temporaryPath, "wx", 0o600);
  let published = false;
  try {
    const byteCount = await writeArchive(file, stage, signal);
    signal?.throwIfAborted();
    const verifiedVersion = lstatSync(temporaryPath, { bigint: true });
    if (!verifiedVersion.isFile() || verifiedVersion.size !== BigInt(byteCount))
      throw new Error("ZIP candidate is not a complete regular file");
    const archiveSha256 = await verifyArchive(
      python,
      temporaryPath,
      stage.entries,
      signal,
    );
    const archive = { byteCount, archiveSha256 };
    await approve?.(archive);
    await waitForSignal();
    signal?.throwIfAborted();
    if (
      !sameFileVersion(
        lstatSync(temporaryPath, { bigint: true }),
        verifiedVersion,
      )
    )
      throw new Error("ZIP candidate changed before publication");
    // Keep an existing archive until the verified replacement is ready.
    renameSync(temporaryPath, outputPath);
    published = true;
    return archive;
  } finally {
    await file.close();
    if (!published) await rm(temporaryPath, { force: true });
  }
}

/** Publish only an independently verified ZIP of the current production build. */
export const createProjectArchive = async (repository, { signal } = {}) => {
  const stage = await createReleaseStage(repository, { signal });
  try {
    const { branch, shortSha } = await readGitMetadata(
      repository,
      stage.sourceRevision,
    );
    const archiveName = buildArchiveName(branch, shortSha);
    const outputPath = resolve(repository, archiveName);
    const archive = await writeVerifiedArchive(outputPath, stage, {
      signal,
      approve: stage.assertCurrent,
    });
    return {
      archiveName,
      ...archive,
      outputPath,
      sourceRevision: stage.sourceRevision,
      sourceInputSha256: stage.sourceInputSha256,
      compilerInputSha256: stage.compilerInputSha256,
      manifestSha256: stage.manifestSha256,
    };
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
    .then(
      ({
        archiveName,
        byteCount,
        sourceRevision,
        sourceInputSha256,
        compilerInputSha256,
        manifestSha256,
        archiveSha256,
      }) => {
        console.log(
          `Archive created successfully: ${archiveName} (${byteCount} total bytes)`,
        );
        if (sourceInputSha256)
          console.log(
            `Approved source measurement ${sourceInputSha256} based on ${sourceRevision}`,
          );
        else console.log(`Source revision ${sourceRevision}`);
        console.log(`Compiler inputs SHA-256 ${compilerInputSha256}`);
        console.log(`Production manifest SHA-256 ${manifestSha256}`);
        console.log(`Archive SHA-256 ${archiveSha256}`);
      },
    )
    .catch((error) => {
      console.error("Error creating zip archive:", error.message);
      process.exitCode = 1;
    })
    .finally(() => {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
    });
}
