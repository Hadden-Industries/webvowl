import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { qualifyZip } from "./packageSealedStaticSite.mjs";
import {
  buildArchiveName,
  createProjectArchive,
  readGitMetadata,
} from "./zip.mjs";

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

describe("buildArchiveName", () => {
  it("creates a filesystem-safe name from the branch and commit", () => {
    expect(buildArchiveName("feature/topic\\windows", "a1b2c3d")).toBe(
      "webvowl-feature-topic-windows-a1b2c3d.zip",
    );
  });
});

describe("readGitMetadata", () => {
  it("reads the current branch and abbreviated commit without shell output", async () => {
    const repository = await mkdtemp(join(tmpdir(), "webvowl-git-"));

    try {
      await execFileAsync("git", ["init"], { cwd: repository });
      await writeFile(join(repository, "tracked.txt"), "tracked content");
      await execFileAsync("git", ["add", "tracked.txt"], { cwd: repository });
      await execFileAsync(
        "git",
        [
          "-c",
          "user.name=WebVOWL Test",
          "-c",
          "user.email=webvowl@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-m",
          "initial commit",
        ],
        { cwd: repository },
      );
      await execFileAsync("git", ["branch", "-M", "feature/test"], {
        cwd: repository,
      });

      const metadata = await readGitMetadata(repository);

      expect(metadata.branch).toBe("feature/test");
      expect(metadata.shortSha).toMatch(/^[a-f\d]{7}$/u);
    } finally {
      await rm(repository, { force: true, recursive: true });
    }
  });
});

describe("createProjectArchive", () => {
  it("refuses an unproven deploy directory and keeps an existing archive", async () => {
    const repository = await mkdtemp(join(tmpdir(), "webvowl-project-"));

    try {
      await execFileAsync("git", ["init"], { cwd: repository });
      await mkdir(join(repository, "deploy"));
      await writeFile(join(repository, "deploy", "index.html"), "WebVOWL");
      await execFileAsync("git", ["add", "deploy/index.html"], {
        cwd: repository,
      });
      await execFileAsync(
        "git",
        [
          "-c",
          "user.name=WebVOWL Test",
          "-c",
          "user.email=webvowl@example.invalid",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-m",
          "initial commit",
        ],
        { cwd: repository },
      );
      await execFileAsync("git", ["branch", "-M", "release/test"], {
        cwd: repository,
      });

      const { branch, shortSha } = await readGitMetadata(repository);
      const outputPath = join(repository, buildArchiveName(branch, shortSha));
      await writeFile(outputPath, "previous archive");

      await expect(createProjectArchive(repository)).rejects.toThrow(
        /production build/iu,
      );
      expect(await readFile(outputPath, "utf8")).toBe("previous archive");
      expect(
        await readFile(join(repository, "deploy", "index.html"), "utf8"),
      ).toBe("WebVOWL");
    } finally {
      await rm(repository, { force: true, recursive: true });
    }
  });
});

describe("the sealed candidate ZIP entry", () => {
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
      const { stdout } = await run();
      const archive = await readFile(output);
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
  });
});
