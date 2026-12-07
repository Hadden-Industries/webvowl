import { createHash } from "node:crypto";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { inventoryPublicFiles } from "../packages/static-site-build/candidate-files.mjs";
import { writeVerifiedArchive } from "./zip.mjs";

const zipCheckId = "webvowl-zip-parity";
const sha256Pattern = /^[a-f0-9]{64}$/u;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function readControl(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (await realpath(path)) !== path) {
    throw new Error(`Expected an unlinked candidate control: ${path}`);
  }
  return readFile(path);
}

async function readDigestedControl(path, expected) {
  const bytes = await readControl(path);
  if (!sha256Pattern.test(expected) || sha256(bytes) !== expected) {
    throw new Error(`Candidate control digest differs: ${path}`);
  }
  return JSON.parse(bytes.toString("utf8"));
}

/** Reopen the exact manifest and verify the whole public inventory. */
export async function readSealedReleaseStage(candidateRoot, manifestSha256) {
  const root = resolve(candidateRoot);
  const manifest = await readDigestedControl(
    join(root, "release-manifest.json"),
    manifestSha256,
  );
  if (manifest.schemaVersion !== 1 || !manifest.siteId) {
    throw new Error("Expected a version 1 public release manifest");
  }
  const directory = join(root, "dist");
  const files = await inventoryPublicFiles(directory, manifest.files);
  for (const [index, file] of files.entries()) {
    const expected = manifest.files[index];
    if (
      file.path !== expected.path ||
      file.size !== expected.size ||
      file.sha256 !== expected.sha256
    ) {
      throw new Error(`Public file differs from its manifest: ${file.path}`);
    }
  }
  return {
    directory,
    entries: files.map(({ path, size, sha256 }) => ({
      name: path,
      size,
      sha256,
    })),
    siteId: manifest.siteId,
    manifestSha256,
  };
}

function zipReceipt(stage, { byteCount, archiveSha256 }) {
  return {
    schemaVersion: 1,
    releaseManifestSha256: stage.manifestSha256,
    archiveSha256,
    archiveSize: byteCount,
    memberPrefix: "webvowl/",
    memberCount: stage.entries.length,
  };
}

/** Produce the native product receipt from the runner's verified freeze. */
export async function qualifyZip(
  candidateRoot,
  manifestSha256,
  privateRoot,
  options,
) {
  const stage = await readSealedReleaseStage(candidateRoot, manifestSha256);
  const archive = await writeVerifiedArchive(
    join(privateRoot, "webvowl-parity.zip"),
    stage,
    options,
  );
  const receiptPath = join(privateRoot, "webvowl-zip-parity.json");
  await writeFile(
    receiptPath,
    JSON.stringify(zipReceipt(stage, archive)) + "\n",
    {
      flag: "wx",
    },
  );
  return {
    name: zipCheckId,
    status: "passed",
    releaseManifestSha256: stage.manifestSha256,
    receiptPath,
  };
}

async function readQualifiedZipReceipt(candidateRoot, stage) {
  const evidence = JSON.parse(
    (await readControl(join(candidateRoot, "release-evidence.json"))).toString(
      "utf8",
    ),
  );
  const verdict = evidence.checks?.[zipCheckId];
  if (
    evidence.schemaVersion !== 1 ||
    evidence.siteId !== stage.siteId ||
    evidence.releaseManifestSha256 !== stage.manifestSha256 ||
    verdict?.status !== "passed" ||
    verdict.releaseManifestSha256 !== stage.manifestSha256 ||
    !sha256Pattern.test(verdict.receiptSha256)
  ) {
    throw new Error("The finished candidate lacks a qualified ZIP verdict");
  }
  if (
    !(await readControl(join(candidateRoot, "release-attestation.jsonl")))
      .length
  ) {
    throw new Error("The finished candidate lacks a release attestation");
  }
  const productEvidence = join(candidateRoot, "product-evidence");
  const envelope = await readDigestedControl(
    join(productEvidence, verdict.receiptSha256 + ".json"),
    verdict.receiptSha256,
  );
  if (
    envelope.schemaVersion !== 1 ||
    envelope.checkId !== zipCheckId ||
    envelope.siteId !== stage.siteId ||
    envelope.sourceCommit !== evidence.sourceCommit ||
    envelope.releaseManifestSha256 !== stage.manifestSha256 ||
    !sha256Pattern.test(envelope.nativeReceiptSha256)
  ) {
    throw new Error("ZIP product receipt does not match the candidate");
  }
  return readDigestedControl(
    join(productEvidence, envelope.nativeReceiptSha256 + ".native"),
    envelope.nativeReceiptSha256,
  );
}

/** Package a finished candidate into a destination outside its sealed tree. */
export async function packageSealedStaticSite(
  candidateRoot,
  manifestSha256,
  archivePath,
  { signal } = {},
) {
  const root = resolve(candidateRoot);
  const outputPath = resolve(archivePath);
  if ((await realpath(dirname(outputPath))) !== dirname(outputPath)) {
    throw new Error("Expected an unlinked ZIP destination directory");
  }
  const destination = relative(await realpath(root), outputPath);
  if (
    destination !== ".." &&
    !destination.startsWith(".." + sep) &&
    !isAbsolute(destination)
  ) {
    throw new Error("The ZIP destination must be outside the sealed candidate");
  }
  if (!outputPath.toLowerCase().endsWith(".zip")) {
    throw new Error("Expected a .zip destination");
  }
  const stage = await readSealedReleaseStage(root, manifestSha256);
  const receipt = await readQualifiedZipReceipt(root, stage);
  const archive = await writeVerifiedArchive(outputPath, stage, {
    signal,
    async approve(verifiedArchive) {
      const actual = zipReceipt(stage, verifiedArchive);
      if (
        Object.keys(actual).some((field) => actual[field] !== receipt[field])
      ) {
        throw new Error(
          "ZIP readback differs from the qualified container receipt",
        );
      }
      await readSealedReleaseStage(root, manifestSha256);
    },
  });
  return { outputPath, ...zipReceipt(stage, archive) };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("ZIP creation interrupted"));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const args = process.argv.slice(2);
    if (args[0] === "--qualify" && args.length === 5) {
      const [, root, manifestSha256, privateRoot, python] = args;
      console.log(
        JSON.stringify(
          await qualifyZip(root, manifestSha256, privateRoot, {
            python,
            signal: cancellation.signal,
          }),
        ),
      );
    } else if (args.length === 3) {
      const [root, manifestSha256, output] = args;
      console.log(
        JSON.stringify(
          await packageSealedStaticSite(root, manifestSha256, output, {
            signal: cancellation.signal,
          }),
          null,
          2,
        ),
      );
    } else {
      throw new Error(
        "Usage: node util/packageSealedStaticSite.mjs <candidate-root> <manifest-sha256> <zip-path>",
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}
