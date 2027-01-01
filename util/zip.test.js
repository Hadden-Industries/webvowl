import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { qualifyZip } from "./packageSealedStaticSite.mjs";
import { writeVerifiedArchive } from "./writeVerifiedZip.mjs";

const execFileAsync = promisify(execFile);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function sealedZipFixture(scratch, version) {
  const root = join(scratch, `candidate-${version}`);
  const privateRoot = join(scratch, `private-${version}`);
  const evidenceDirectory = join(root, "product-evidence");
  const lazyPath = `assets/lazy-${version}.js`;
  const html = `<script type="module" src="./${lazyPath}"></script>\n`;
  const worker = `export default "${version}";\n`;
  await Promise.all([
    mkdir(join(root, "dist", "assets"), { recursive: true }),
    mkdir(evidenceDirectory, { recursive: true }),
    mkdir(privateRoot),
  ]);
  const manifest = JSON.stringify({
    schemaVersion: 1,
    siteId: "webvowl",
    files: [
      [lazyPath, worker, "text/javascript", []],
      ["index.html", html, "text/html", [lazyPath]],
    ].map(([path, bytes, contentType, references]) => ({
      path,
      size: Buffer.byteLength(bytes),
      sha256: digest(bytes),
      contentType,
      contentEncoding: null,
      contentDisposition: "inline",
      cacheClass: "revalidate",
      references,
    })),
  });
  const manifestPath = join(root, "release-manifest.json");
  const manifestSha256 = digest(manifest);
  const workerPath = join(root, "dist", lazyPath);
  await Promise.all([
    writeFile(manifestPath, manifest),
    writeFile(join(root, "dist", "index.html"), html),
    writeFile(workerPath, worker),
  ]);

  const check = await qualifyZip(root, manifestSha256, privateRoot);
  const nativeReceipt = await readFile(check.receiptPath);
  const nativeReceiptSha256 = digest(nativeReceipt);
  const sourceCommit = "a".repeat(40);
  const envelope = JSON.stringify({
    schemaVersion: 1,
    checkId: check.name,
    siteId: "webvowl",
    sourceCommit,
    releaseManifestSha256: manifestSha256,
    nativeReceiptSha256,
  });
  const receiptSha256 = digest(envelope);
  const evidence = JSON.stringify({
    schemaVersion: 1,
    siteId: "webvowl",
    sourceCommit,
    releaseManifestSha256: manifestSha256,
    checks: {
      [check.name]: {
        status: check.status,
        releaseManifestSha256: manifestSha256,
        receiptSha256,
      },
    },
  });
  const evidencePath = join(root, "release-evidence.json");
  await Promise.all([
    writeFile(
      join(evidenceDirectory, nativeReceiptSha256 + ".native"),
      nativeReceipt,
    ),
    writeFile(join(evidenceDirectory, receiptSha256 + ".json"), envelope),
    writeFile(evidencePath, evidence),
    writeFile(join(root, "release-attestation.jsonl"), "synthetic fixture\n"),
  ]);
  return {
    root,
    workerPath,
    manifest,
    manifestPath,
    manifestSha256,
    evidence,
    evidencePath,
    evidenceSha256: digest(evidence),
    nativeReceipt: JSON.parse(nativeReceipt),
  };
}

describe("the sealed candidate ZIP entry", () => {
  // Concurrent packaging runs, a mismatch run and their independent Python
  // readbacks can exceed Jest's 5 s default on slower Windows machines.
  it("packages the earlier selection after a competing build and preserves the prior archive on mismatch", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "webvowl-sealed-zip-"));
    try {
      const selected = await sealedZipFixture(scratch, "selected");
      const competing = await sealedZipFixture(scratch, "competing");
      const output = join(scratch, "webvowl.zip");
      const run = ({
        manifestSha256 = selected.manifestSha256,
        evidenceSha256 = selected.evidenceSha256,
        zipPath = output,
      } = {}) =>
        execFileAsync(process.execPath, [
          "util/packageSealedStaticSite.mjs",
          selected.root,
          manifestSha256,
          evidenceSha256,
          zipPath,
        ]);
      const [{ stdout }, concurrent] = await Promise.all([run(), run()]);
      const archive = await readFile(output);
      expect(concurrent.stdout).toBe(stdout);
      expect(JSON.parse(stdout)).toEqual({
        ...selected.nativeReceipt,
        outputPath: output,
      });
      expect(digest(archive)).toBe(selected.nativeReceipt.archiveSha256);
      expect(digest(archive)).not.toBe(competing.nativeReceipt.archiveSha256);
      expect(await readFile(selected.manifestPath, "utf8")).toBe(
        selected.manifest,
      );
      expect(await readFile(selected.evidencePath, "utf8")).toBe(
        selected.evidence,
      );

      await expect(
        run({ manifestSha256: competing.manifestSha256 }),
      ).rejects.toThrow(/control digest differs.*release-manifest\.json/u);
      await expect(
        run({ evidenceSha256: competing.evidenceSha256 }),
      ).rejects.toThrow(/control digest differs.*release-evidence\.json/u);
      await writeFile(selected.evidencePath, selected.evidence + "\n");
      await expect(run()).rejects.toThrow(
        /control digest differs.*release-evidence\.json/u,
      );
      await writeFile(selected.evidencePath, competing.evidence);
      await expect(
        run({ evidenceSha256: competing.evidenceSha256 }),
      ).rejects.toThrow(/lacks a qualified ZIP verdict/u);
      await writeFile(selected.evidencePath, selected.evidence);
      await expect(
        run({ zipPath: join(selected.root, "dist", "leak.zip") }),
      ).rejects.toThrow(/outside the sealed candidate/u);
      await writeFile(selected.workerPath, "edited lazy chunk");
      await expect(run()).rejects.toThrow(/differs from its manifest/u);
      expect(await readFile(output)).toEqual(archive);
    } finally {
      await rm(scratch, { force: true, recursive: true });
    }
  }, 30000);

  it("preserves the prior archive when independent readback finds wrong member bytes", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "webvowl-zip-readback-"));
    try {
      const output = join(scratch, "webvowl.zip");
      await writeFile(output, "previous archive");
      await writeFile(join(scratch, "index.html"), "new-page");
      const stage = {
        directory: scratch,
        entries: [{ name: "index.html", size: 8, sha256: digest("old-page") }],
      };
      await expect(writeVerifiedArchive(output, stage)).rejects.toThrow(
        /ZIP readback failed.*Wrong ZIP member bytes/u,
      );
      expect(await readFile(output, "utf8")).toBe("previous archive");
      expect((await readdir(scratch)).sort()).toEqual([
        "index.html",
        "webvowl.zip",
      ]);
    } finally {
      await rm(scratch, { force: true, recursive: true });
    }
  });
});
