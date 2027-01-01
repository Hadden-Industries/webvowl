import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import Ajv2020 from "ajv/dist/2020.js";

import { inventoryPublicFiles } from "./candidate-files.mjs";
import {
  materializeSignedSource,
  protectedSourceLocations,
} from "./signed-source.mjs";
import { nodeDependencySha256, toolDirectorySha256 } from "./tool-profile.mjs";

export { toolDirectorySha256 } from "./tool-profile.mjs";

const digestPattern = /^[0-9a-f]{64}$/u;
const execute = promisify(execFile);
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
  "tool-profile.mjs",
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
  const validator = new Ajv2020();
  const schemas = new Map();
  for (const name of schemaNames) {
    const schema = join(contract.directory, name);
    await regularPath(schema);
    const schemaBytes = await readFile(schema);
    if (digest(schemaBytes) !== manifest.schemas[name]) {
      throw new Error(`Contract schema changed: ${name}`);
    }
    schemas.set(
      name,
      validator.compile(JSON.parse(schemaBytes.toString("utf8"))),
    );
  }
  return schemas;
}

function verifyDocument(schemas, name, bytes) {
  const check = schemas.get(name);
  const document = JSON.parse(bytes.toString("utf8"));
  if (!check(document)) {
    const error = check.errors[0];
    throw new Error(
      `${name} refused ${error.instancePath || "/"}: ${error.message}`,
    );
  }
  if (name === "release-manifest.schema.json") {
    for (const file of document.files) {
      const parameters = new Set();
      for (const [, name] of file.contentDisposition.matchAll(
        /"(?:[^"\\]|\\.)*"|; *([^ =]+) *=/gu,
      )) {
        if (name === undefined) continue;
        const key = name.toLowerCase();
        if (parameters.has(key)) {
          throw new Error(
            `Content-Disposition repeats parameter '${key}' for ${file.path}.`,
          );
        }
        parameters.add(key);
      }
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
    let sha256;
    if (input.kind === "directory") {
      sha256 = await toolDirectorySha256(input.path);
    } else {
      if (input.kind !== undefined && input.kind !== "file") {
        throw new Error(`Unknown build input kind: ${input.id}`);
      }
      await regularPath(input.path, { allowHardlinks: true });
      sha256 = await fileDigest(input.path);
    }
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
  return digest(
    documentBytes({
      files: inventory,
      validationRuntimeSha256: await nodeDependencySha256(
        "ajv",
        import.meta.url,
      ),
    }),
  );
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

async function createAttempt(parent, attempts) {
  // Node's Windows mkdtemp can fail on a long absolute prefix. Exclusive
  // mkdir supports extended paths and refuses an existing directory.
  const attempt = join(parent, `.ssb-${randomBytes(12).toString("base64url")}`);
  await mkdir(attempt, { mode: 0o700 });
  const identity = await regularPath(attempt, { directory: true });
  attempts.push({ parent, attempt, identity });
  return attempt;
}

async function windowsScratch(parent, protectedLocations, attempts) {
  const unavailable = new Set([
    "ENOENT",
    "ENOTDIR",
    "EACCES",
    "EPERM",
    "EROFS",
    "ENAMETOOLONG",
  ]);
  const temp = await realpath(tmpdir()).catch((error) => {
    if (!unavailable.has(error.code)) throw error;
    return undefined;
  });
  if (
    !temp ||
    temp.length >= parent.length ||
    [...protectedLocations].some((location) => enclosedBy(location, temp))
  ) {
    return undefined;
  }
  try {
    return await createAttempt(temp, attempts);
  } catch (error) {
    if (error.syscall !== "mkdir" || !unavailable.has(error.code)) throw error;
    return undefined;
  }
}

async function cleanupAttempts(attempts) {
  const failures = [];
  for (const { parent, attempt, identity } of attempts.toReversed()) {
    try {
      await removeAttempt(parent, attempt, identity);
    } catch (error) {
      failures.push({ path: attempt, error });
    }
  }
  return failures;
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

async function loadDriver(request) {
  const file = request.recipeDriver;
  await regularPath(file, { allowHardlinks: true });
  if ((await fileDigest(file)) !== request.recipeSha256) {
    throw new Error("The driver differs from the approved recipe identity.");
  }
  const url = pathToFileURL(file);
  url.searchParams.set("sha256", request.recipeSha256);
  const module = await import(url);
  if (typeof module.createDriver !== "function") {
    throw new Error("The approved module does not export createDriver.");
  }
  const driverRequest = { ...request, profile: recipeProfile(request.profile) };
  return module.createDriver(driverRequest, {
    attest: (job) => attestWithApprovedTool(request.profile, job),
  });
}

function recipeProfile(profile) {
  return {
    ...profile,
    inputs: profile.inputs.filter(
      ({ id }) => id !== "release-attestor-settings",
    ),
  };
}

async function attestWithApprovedTool(profile, job) {
  const node = profile.inputs.find(({ id }) => id === "node");
  const signer = profile.inputs.find(({ id }) => id === "release-attestor");
  const settings = profile.inputs.find(
    ({ id }) => id === "release-attestor-settings",
  );
  if (
    !node ||
    !signer ||
    node.kind === "directory" ||
    signer.kind === "directory" ||
    settings?.kind === "directory"
  ) {
    throw new Error(
      "The controller must pin the Node executable and detached attestation tool.",
    );
  }
  const { stdout } = await execute(
    node.path,
    [
      signer.path,
      "--manifest",
      job.manifestPath,
      "--evidence",
      job.evidencePath,
    ],
    {
      encoding: "buffer",
      env: {
        ...Object.fromEntries(
          [
            "SystemRoot",
            "ProgramData",
            "USERPROFILE",
            "USERNAME",
            "SSH_AUTH_SOCK",
          ].flatMap((name) =>
            process.env[name] ? [[name, process.env[name]]] : [],
          ),
        ),
        ...(settings ? { STATIC_SITE_LOCAL_SIGNER_CONFIG: settings.path } : {}),
      },
      signal: job.signal,
      windowsHide: true,
      cwd: dirname(signer.path),
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  return stdout;
}

async function freezeOutput(recipeRoot, publicRoot, declarations, files) {
  for (const { path } of files) {
    const destination = join(publicRoot, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(
      join(recipeRoot, path),
      destination,
      constants.COPYFILE_EXCL,
    );
  }
  const frozen = await inventoryPublicFiles(publicRoot, declarations);
  if (!documentBytes(files).equals(documentBytes(frozen))) {
    throw new Error(
      "The recipe output changed while the verified snapshot was copied.",
    );
  }
}

/**
 * An installed driver runs one site recipe, qualifies its public output, and
 * optionally obtains detached attestation from an issuer outside the recipe process.
 * The candidate is discoverable only after its complete directory is sealed.
 */
export async function buildStaticSite(input, { signal } = {}) {
  requireReleaseIdentity(input);
  const { signRelease = true } = input;
  if (typeof signRelease !== "boolean") {
    throw new Error("signRelease must be a boolean.");
  }
  signal?.throwIfAborted();
  const request = signRelease
    ? input
    : {
        ...input,
        profile: {
          ...input.profile,
          inputs: input.profile.inputs.filter(
            ({ id }) =>
              id !== "release-attestor" && id !== "release-attestor-settings",
          ),
        },
      };
  const tooling = await verifyProfile(request.profile);
  const sourceSettings = { ...request.source };
  for (const [id, field] of [
    ["git", "gitExecutable"],
    ["ssh-keygen", "signingProgram"],
    ["source-allowed-signers", "allowedSignersFile"],
  ]) {
    const pinned = request.profile.inputs.find((entry) => entry.id === id);
    const selected = sourceSettings[field];
    const approvedPath =
      pinned?.kind !== "directory" && pinned
        ? await realpath(pinned.path)
        : undefined;
    const selectedPath =
      typeof selected === "string" && isAbsolute(selected)
        ? await realpath(selected).catch(() => undefined)
        : undefined;
    if (!approvedPath || selectedPath !== approvedPath) {
      throw new Error(
        `The controller must pin the selected source verification input: ${id}.`,
      );
    }
    sourceSettings[field] = approvedPath;
  }
  await regularPath(request.candidateParent, { directory: true });
  const parent = resolve(request.candidateParent);
  const protectedLocations = await protectedSourceLocations(sourceSettings);
  if (
    [...protectedLocations].some((location) => enclosedBy(location, parent))
  ) {
    throw new Error(
      "The candidate parent must be outside the source checkout.",
    );
  }
  const schemas = await verifyContract(request.contract);
  const driver = await loadDriver({ ...request, source: sourceSettings });
  const runnerSha256 = await runnerDigest();
  const attempts = [];
  const attempt = await createAttempt(parent, attempts);
  const pending = join(attempt, "candidate");
  const publicRoot = join(pending, "dist");
  const candidateRoot = join(parent, `candidate-${randomUUID()}`);
  let sealed;
  try {
    // Keep the final rename on the destination volume. Native Windows tools
    // can still misresolve imports at MAX_PATH even with long paths enabled.
    const scratch =
      process.platform === "win32"
        ? ((await windowsScratch(parent, protectedLocations, attempts)) ??
          attempt)
        : attempt;
    const sourceRoot = join(scratch, "source");
    const privateRoot = join(scratch, "private");
    const recipeRoot = join(scratch, "recipe-output");
    await mkdir(sourceRoot);
    await mkdir(privateRoot);
    await mkdir(recipeRoot);
    await mkdir(pending);
    await mkdir(publicRoot);
    const signerList = await readFile(sourceSettings.allowedSignersFile);
    const approvedSigners = request.profile.inputs.find(
      ({ id }) => id === "source-allowed-signers",
    );
    if (digest(signerList) !== approvedSigners.sha256) {
      throw new Error(
        "The approved source signer list changed before capture.",
      );
    }
    const allowedSignersFile = join(privateRoot, "source-allowed-signers");
    await writeFile(allowedSignersFile, signerList, { flag: "wx" });
    const source = await materializeSignedSource(
      { ...sourceSettings, allowedSignersFile },
      sourceRoot,
      privateRoot,
    );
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
      publicRoot: recipeRoot,
      privateRoot,
      source,
      profile: recipeProfile(request.profile),
      signal,
    };
    const declarations = await driver.runRecipe(job);
    signal?.throwIfAborted();
    const files = await inventoryPublicFiles(recipeRoot, declarations);
    const manifestBytes = documentBytes({
      schemaVersion: 1,
      siteId: request.siteId,
      files,
    });
    const manifestSha256 = digest(manifestBytes);
    verifyDocument(schemas, "release-manifest.schema.json", manifestBytes);
    const manifestPath = join(pending, "release-manifest.json");
    const evidencePath = join(pending, "release-evidence.json");
    const productEvidence = join(pending, "product-evidence");
    await freezeOutput(recipeRoot, publicRoot, declarations, files);
    await writeFile(manifestPath, manifestBytes, { flag: "wx" });
    const { checks, receipts, nativeReceipts } = await productChecks(
      driver,
      {
        ...job,
        publicRoot,
        files,
        manifestPath,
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
    verifyDocument(schemas, "release-evidence.schema.json", evidenceBytes);
    for (const bytes of receipts.values()) {
      verifyDocument(schemas, "product-receipt.schema.json", bytes);
    }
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
    let attestation;
    if (signRelease) {
      attestation = await driver.attest({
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
    if ((await fileDigest(request.recipeDriver)) !== request.recipeSha256) {
      throw new Error("The pinned recipe driver changed during production.");
    }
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
    const attestationPath = join(pending, "release-attestation.jsonl");
    if (signRelease) {
      await writeFile(attestationPath, attestation, {
        flag: "wx",
      });
    } else {
      const unexpected = await lstat(attestationPath).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (unexpected) {
        throw new Error(
          "An unsigned candidate cannot contain a release attestation.",
        );
      }
    }
    signal?.throwIfAborted();
    await rename(pending, candidateRoot);
    sealed = {
      candidateRoot,
      releaseSigned: signRelease,
      manifestSha256,
      evidenceSha256: digest(evidenceBytes),
      sourceCommit: source.commit,
    };
  } catch (error) {
    const failures = await cleanupAttempts(attempts);
    if (failures.length) {
      throw new AggregateError(
        [error, ...failures.map((entry) => entry.error)],
        `Build failed and cleanup remains pending at ${failures.map((entry) => entry.path).join(", ")}`,
        { cause: error },
      );
    }
    throw error;
  }
  const failures = await cleanupAttempts(attempts);
  if (failures.length) {
    const paths = failures.map((entry) => entry.path);
    return {
      ...sealed,
      scratchCleanupPending: paths[0],
      scratchCleanupPaths: paths,
    };
  }
  return sealed;
}
