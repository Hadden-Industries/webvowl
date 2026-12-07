import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";

import { inventoryPublicFiles } from "./candidate-files.mjs";
import { materializeSignedSource } from "./signed-source.mjs";

const digestPattern = /^[0-9a-f]{64}$/u;
const schemaNames = [
  "product-receipt.schema.json",
  "release-evidence.schema.json",
  "release-manifest.schema.json",
];
const runnerMembers = [
  "candidate-files.mjs",
  "cli.mjs",
  "index.mjs",
  "package.json",
  "signed-source.mjs",
];

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function documentBytes(document) {
  return Buffer.from(JSON.stringify(document, null, 2) + "\n");
}

async function fileDigest(file) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}

function enclosedBy(root, member) {
  const path = relative(root, member);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

async function regularPath(
  path,
  { directory = false, allowHardlinks = false } = {},
) {
  if (!isAbsolute(path)) throw new Error("Expected an absolute local path.");
  const locator = resolve(path);
  const info = await lstat(locator, { bigint: true });
  if ((await realpath(locator)) !== locator || info.isSymbolicLink()) {
    throw new Error(`Linked build path: ${locator}`);
  }
  if (
    directory
      ? !info.isDirectory()
      : !info.isFile() || (!allowHardlinks && info.nlink !== 1n)
  ) {
    throw new Error(`Unexpected build path type: ${locator}`);
  }
  return info;
}

async function verifyContract(contract) {
  await regularPath(contract.directory, { directory: true });
  const descriptor = join(contract.directory, "contract.json");
  await regularPath(descriptor);
  const bytes = await readFile(descriptor);
  if (
    !digestPattern.test(contract.sha256) ||
    digest(bytes) !== contract.sha256
  ) {
    throw new Error("The release contract differs from the approved digest.");
  }
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.semantics?.dispositionParameterNames !==
      "case-insensitive-unique" ||
    manifest.semantics?.productEvidenceDirectory !== "product-evidence" ||
    manifest.semantics?.productReceiptSuffix !== ".json" ||
    manifest.semantics?.nativeReceiptSuffix !== ".native" ||
    Object.keys(manifest.schemas ?? {})
      .sort()
      .join("/") !== schemaNames.join("/")
  ) {
    throw new Error(
      "The release contract does not describe the supported schemas.",
    );
  }
  for (const name of schemaNames) {
    const schema = join(contract.directory, name);
    await regularPath(schema);
    if ((await fileDigest(schema)) !== manifest.schemas[name]) {
      throw new Error(`Contract schema changed: ${name}`);
    }
  }
}

async function verifyProfile(profile) {
  if (
    profile.nodeVersion !== process.version ||
    profile.platform !== process.platform ||
    profile.architecture !== process.arch ||
    !Array.isArray(profile.inputs)
  ) {
    throw new Error("The runtime differs from the selected build profile.");
  }
  const hashes = new Map();
  for (const input of profile.inputs) {
    if (typeof input.id !== "string" || !input.id || hashes.has(input.id)) {
      throw new Error("Build inputs must have distinct, nonempty identities.");
    }
    // Installed tool binaries may share bytes by hard link. Their exact
    // hashes are pinned, while captured public files own independent bytes.
    await regularPath(input.path, { allowHardlinks: true });
    const sha256 = await fileDigest(input.path);
    if (sha256 !== input.sha256) {
      throw new Error(`Build input differs from its pin: ${input.id}`);
    }
    hashes.set(input.id, sha256);
  }
  return Object.fromEntries([...hashes.entries()].sort());
}

async function runnerDigest() {
  const inventory = [];
  for (const name of runnerMembers) {
    const bytes = await readFile(new URL(name, import.meta.url));
    inventory.push({ name, sha256: digest(bytes) });
  }
  return digest(documentBytes(inventory));
}

function requireReleaseIdentity(request) {
  for (const field of [
    "siteId",
    "policyRevision",
    "sourceRepository",
    "builderId",
    "buildType",
  ]) {
    if (typeof request[field] !== "string" || !request[field].trim()) {
      throw new Error(`Missing production identity: ${field}`);
    }
  }
  for (const field of ["sourceReviewSha256", "recipeSha256"]) {
    if (!digestPattern.test(request[field] ?? "")) {
      throw new Error(`Missing production digest: ${field}`);
    }
  }
  if (
    !Array.isArray(request.requiredChecks) ||
    request.requiredChecks.some(
      (check) => typeof check !== "string" || !check,
    ) ||
    new Set(request.requiredChecks).size !== request.requiredChecks.length
  ) {
    throw new Error("Select the required product check identities.");
  }
}

async function productChecks(driver, build, required) {
  const reports = await driver.qualify(build);
  const checks = new Map();
  const receipts = new Map();
  const nativeReceipts = new Map();
  if (!Array.isArray(reports)) throw new Error("Expected product verdicts.");
  for (const report of reports) {
    if (
      typeof report.name !== "string" ||
      !report.name ||
      checks.has(report.name) ||
      report.status !== "passed" ||
      report.releaseManifestSha256 !== build.manifestSha256
    ) {
      throw new Error(`Invalid product verdict: ${report.name}`);
    }
    const receipt = resolve(report.receiptPath);
    if (!enclosedBy(build.privateRoot, receipt)) {
      throw new Error(
        `Product receipt is outside build custody: ${report.name}`,
      );
    }
    await regularPath(receipt);
    const nativeReceiptSha256 = await fileDigest(receipt);
    nativeReceipts.set(nativeReceiptSha256, receipt);
    const envelope = documentBytes({
      schemaVersion: 1,
      checkId: report.name,
      siteId: build.siteId,
      sourceCommit: build.source.commit,
      releaseManifestSha256: build.manifestSha256,
      nativeReceiptSha256,
    });
    const receiptSha256 = digest(envelope);
    receipts.set(receiptSha256, envelope);
    checks.set(report.name, {
      status: "passed",
      releaseManifestSha256: build.manifestSha256,
      receiptSha256,
    });
  }
  for (const name of required) {
    if (!checks.has(name)) throw new Error(`Missing product verdict: ${name}`);
  }
  return {
    checks: Object.fromEntries([...checks.entries()].sort()),
    receipts,
    nativeReceipts,
  };
}

async function removeAttempt(parent, attempt, identity) {
  if (!enclosedBy(parent, attempt) || attempt === parent) {
    throw new Error("The attempt directory is outside its owned parent.");
  }
  const actual = await regularPath(attempt, { directory: true });
  if (actual.dev !== identity.dev || actual.ino !== identity.ino) {
    throw new Error("The attempt directory changed ownership.");
  }
  await rm(attempt, { recursive: true, force: false });
}

/**
 * An installed driver runs one site recipe, qualifies its public output, and
 * obtains detached attestation from an issuer outside the recipe process.
 * The candidate is discoverable only after its complete directory is sealed.
 */
export async function buildStaticSite(request, driver, { signal } = {}) {
  requireReleaseIdentity(request);
  signal?.throwIfAborted();
  await regularPath(request.candidateParent, { directory: true });
  const parent = resolve(request.candidateParent);
  if (enclosedBy(resolve(request.source.repository), parent)) {
    throw new Error(
      "The candidate parent must be outside the source checkout.",
    );
  }
  await verifyContract(request.contract);
  const tooling = await verifyProfile(request.profile);
  const runnerSha256 = await runnerDigest();
  const attempt = await mkdtemp(join(parent, ".static-site-build-"));
  const identity = await regularPath(attempt, { directory: true });
  const sourceRoot = join(attempt, "source");
  const privateRoot = join(attempt, "private");
  const pending = join(attempt, "candidate");
  const publicRoot = join(pending, "dist");
  const candidateRoot = join(parent, `candidate-${randomUUID()}`);
  let sealed;
  try {
    await mkdir(sourceRoot);
    await mkdir(privateRoot);
    await mkdir(pending);
    await mkdir(publicRoot);
    const source = await materializeSignedSource(request.source, sourceRoot);
    const buildInputsSha256 = digest(
      documentBytes({
        sourceSha256: source.sourceSha256,
        runnerSha256,
        recipeSha256: request.recipeSha256,
        runtime: [process.version, process.platform, process.arch],
        tooling,
        parameters: request.profile.parameters ?? {},
      }),
    );
    const job = {
      sourceRoot,
      publicRoot,
      privateRoot,
      source,
      profile: request.profile,
      signal,
    };
    const declarations = await driver.runRecipe(job);
    signal?.throwIfAborted();
    const files = await inventoryPublicFiles(publicRoot, declarations);
    const manifestBytes = documentBytes({
      schemaVersion: 1,
      siteId: request.siteId,
      files,
    });
    const manifestSha256 = digest(manifestBytes);
    const manifestPath = join(pending, "release-manifest.json");
    const evidencePath = join(pending, "release-evidence.json");
    const productEvidence = join(pending, "product-evidence");
    const { checks, receipts, nativeReceipts } = await productChecks(
      driver,
      {
        ...job,
        files,
        manifestSha256,
        siteId: request.siteId,
      },
      request.requiredChecks,
    );
    const evidenceBytes = documentBytes({
      schemaVersion: 1,
      contractSha256: request.contract.sha256,
      releaseManifestSha256: manifestSha256,
      siteId: request.siteId,
      policyRevision: request.policyRevision,
      sourceRepository: request.sourceRepository,
      sourceCommit: source.commit,
      sourceSigner: source.signer,
      sourceReviewSha256: request.sourceReviewSha256,
      builderId: request.builderId,
      buildType: request.buildType,
      recipeSha256: request.recipeSha256,
      buildInputsSha256,
      checks,
    });
    await writeFile(manifestPath, manifestBytes, { flag: "wx" });
    await writeFile(evidencePath, evidenceBytes, { flag: "wx" });
    if (receipts.size) {
      await mkdir(productEvidence);
      for (const [hash, bytes] of receipts) {
        await writeFile(join(productEvidence, hash + ".json"), bytes, {
          flag: "wx",
        });
      }
      for (const [hash, source] of nativeReceipts) {
        await copyFile(
          source,
          join(productEvidence, hash + ".native"),
          constants.COPYFILE_EXCL,
        );
      }
    }
    const attestation = await driver.attest({
      manifestPath,
      evidencePath,
      manifestSha256,
      evidenceSha256: digest(evidenceBytes),
      sourceCommit: source.commit,
      signal,
    });
    if (!(attestation instanceof Uint8Array) || attestation.length === 0) {
      throw new Error(
        "The issuer did not supply a detached attestation bundle.",
      );
    }
    for (const input of source.files) {
      const path = join(sourceRoot, input.path);
      await regularPath(path);
      if ((await fileDigest(path)) !== input.sha256) {
        throw new Error(
          `The captured source changed during production: ${input.path}`,
        );
      }
    }
    await verifyProfile(request.profile);
    for (const [extension, inventory] of [
      [".json", receipts],
      [".native", nativeReceipts],
    ]) {
      for (const hash of inventory.keys()) {
        const path = join(productEvidence, hash + extension);
        await regularPath(path);
        if ((await fileDigest(path)) !== hash) {
          throw new Error("A product receipt changed while signing.");
        }
      }
    }
    const repeated = await inventoryPublicFiles(publicRoot, declarations);
    if (
      !manifestBytes.equals(
        documentBytes({
          schemaVersion: 1,
          siteId: request.siteId,
          files: repeated,
        }),
      ) ||
      !manifestBytes.equals(await readFile(manifestPath)) ||
      !evidenceBytes.equals(await readFile(evidencePath))
    ) {
      throw new Error(
        "Candidate bytes changed while product evidence was being prepared.",
      );
    }
    await writeFile(join(pending, "release-attestation.jsonl"), attestation, {
      flag: "wx",
    });
    signal?.throwIfAborted();
    await rename(pending, candidateRoot);
    sealed = { candidateRoot, manifestSha256, sourceCommit: source.commit };
  } finally {
    await removeAttempt(parent, attempt, identity);
  }
  return sealed;
}
