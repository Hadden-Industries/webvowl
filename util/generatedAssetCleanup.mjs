import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, win32 } from "node:path";

import {
  allProductionInputsAreCommitted,
  createCopiedSourceCheck,
  measureReleaseSource,
  releaseSourceApproval,
} from "./releaseSource.mjs";

export const GENERATED_ASSET_MANIFEST = ".vite/webvowl-generated-assets.json";
const legacyManifestName = ".vite/webvowl-generated-js.json";
const buildAttemptName = ".vite/webvowl-build-attempt";
const productionReleaseName = ".vite/webvowl-production-release.json";
const legacyJavaScript = /^(?:js|assets)\/[A-Za-z0-9._~-]+\.js$/u;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validHash = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const validBuildAttempt = (value) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
    value,
  );

function productionReceipt(bytes) {
  if (!bytes) return undefined;
  let receipt;
  try {
    receipt = JSON.parse(bytes);
  } catch {
    return undefined;
  }
  const version = receipt?.schemaVersion;
  const clean = receipt?.sourceInputSha256 === undefined;
  const measured = validHash(receipt?.sourceInputSha256);
  // Older receipts retain ownership of their control file during rebuild.
  const recognized =
    (version === 1 && clean) ||
    (version === 2 && measured) ||
    (version === 3 && (clean || measured));
  return recognized &&
    receipt.mode === "production" &&
    validBuildAttempt(receipt.buildAttempt) &&
    validHash(receipt.manifestSha256) &&
    typeof receipt.sourceRevision === "string" &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(receipt.sourceRevision)
    ? receipt
    : undefined;
}

function outputPath(name) {
  if (
    typeof name !== "string" ||
    !name ||
    win32.isAbsolute(name) ||
    /[\\:]/u.test(name) ||
    [...name].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    name
      .split("/")
      .some(
        (part) => !part || part === "." || part === ".." || /[. ]$/u.test(part),
      )
  )
    throw new Error(`Unsafe generated asset path: ${JSON.stringify(name)}`);
  return name;
}

function info(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Inspect every component, including dangling links; never follow redirected output. */
export function inspectGeneratedAsset(outputDirectory, name, kind = "file") {
  outputPath(name);
  let path = outputDirectory;
  let current = info(path);
  if (!current) return undefined;
  if (current.isSymbolicLink() || !current.isDirectory())
    throw new Error("Generated asset output is not a regular directory");
  const parts = name.split("/");
  for (let index = 0; index < parts.length; index++) {
    path = join(path, parts[index]);
    current = info(path);
    if (!current) return undefined;
    if (current.isSymbolicLink())
      throw new Error(`Redirected generated asset path: ${name}`);
    if (index < parts.length - 1 || kind === "directory") {
      if (!current.isDirectory())
        throw new Error(`Generated asset parent is not a directory: ${name}`);
    } else if (!current.isFile()) {
      throw new Error(`Generated asset is not a regular file: ${name}`);
    }
  }
  return path;
}

function parents(name) {
  const parts = name.split("/");
  return parts
    .slice(0, -1)
    .map((_part, index) => parts.slice(0, index + 1).join("/"));
}

function control(outputDirectory, name) {
  const path = inspectGeneratedAsset(outputDirectory, name);
  return path ? readFileSync(path) : undefined;
}

function git(directory, ...args) {
  return execFileSync("git", ["--no-optional-locks", ...args], {
    cwd: directory,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  }).trim();
}

function gitRoot(directory) {
  try {
    return realpathSync(git(directory, "rev-parse", "--show-toplevel"));
  } catch {
    return undefined;
  }
}

function cleanRevision(repository) {
  try {
    const revision = git(repository, "rev-parse", "--verify", "HEAD");
    const status = git(
      repository,
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=normal",
      "--ignore-submodules=none",
    );
    // Local files retained under deploy are output. Tracked edits still affect source identity.
    if (
      status
        .split("\0")
        .every((entry) => !entry || entry.startsWith("?? deploy/")) &&
      allProductionInputsAreCommitted(repository, revision) &&
      revision === git(repository, "rev-parse", "--verify", "HEAD")
    )
      return revision;
  } catch {
    // An unavailable source identity does not prevent ordinary local builds.
  }
  return undefined;
}

function matchesReleaseSource(repository, sourceRevision, sourceInputSha256) {
  if (!sourceInputSha256) return cleanRevision(repository) === sourceRevision;
  const current = measureReleaseSource(repository);
  return (
    current.sourceRevision === sourceRevision &&
    current.sourceInputSha256 === sourceInputSha256
  );
}

function usesReleaseConfiguration(repository, configuration) {
  const path = join(repository, "vite.config.mjs");
  if (!info(path)) return true;
  const inline = configuration.inlineConfig;
  const cliOptions = new Set([
    "mode",
    "configFile",
    "configLoader",
    "logLevel",
    "clearScreen",
  ]);
  // Vite creates these empty option records even without command-line overrides.
  const optionRecords = new Set(["build", "worker", "optimizeDeps"]);
  // The checked-in Vite configuration owns public membership as well as build mode.
  return (
    resolve(configuration.configFile ?? "") === path &&
    Object.entries(inline ?? {}).every(
      ([name, value]) =>
        value === undefined ||
        cliOptions.has(name) ||
        (optionRecords.has(name) &&
          Object.values(value).every((option) => option === undefined)),
    )
  );
}

function ensureControlDirectory(outputDirectory, name) {
  for (const parent of parents(name)) {
    if (!inspectGeneratedAsset(outputDirectory, parent, "directory"))
      mkdirSync(join(outputDirectory, parent));
  }
}

function writeBuildControl(outputDirectory, name, bytes) {
  if (!info(outputDirectory)) mkdirSync(outputDirectory);
  ensureControlDirectory(outputDirectory, name);
  assertOwnedBuildControl(outputDirectory, name);
  const temporaryPath = join(outputDirectory, `${name}.${randomUUID()}.tmp`);
  const descriptor = openSync(temporaryPath, "wx");
  try {
    try {
      writeFileSync(descriptor, bytes);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporaryPath, join(outputDirectory, name));
  } finally {
    if (info(temporaryPath)) unlinkSync(temporaryPath);
  }
}

function assertOwnedBuildControl(outputDirectory, name) {
  const existing = control(outputDirectory, name);
  if (
    existing &&
    !(name === buildAttemptName
      ? validBuildAttempt(existing.toString())
      : productionReceipt(existing))
  )
    throw new Error(`Refusing to overwrite unrelated build control: ${name}`);
}

// Probe existing entries read-only: filesystem case rules need not match the OS.
function pathIdentity(outputDirectory) {
  let directory = outputDirectory;
  for (;;) {
    const current = info(directory);
    if (current?.isDirectory() && !current.isSymbolicLink()) {
      for (const name of readdirSync(directory)) {
        const alternative = name.replace(/[a-z]/iu, (letter) =>
          letter === letter.toUpperCase()
            ? letter.toLowerCase()
            : letter.toUpperCase(),
        );
        if (alternative === name) continue;
        const original = info(join(directory, name));
        const alternate = info(join(directory, alternative));
        if (!original || original.isSymbolicLink()) continue;
        const insensitive =
          alternate?.dev === original.dev && alternate?.ino === original.ino;
        return insensitive ? (name) => name.toLowerCase() : (name) => name;
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return (name) => name;
    directory = parent;
  }
}

function parseManifest(bytes, identity) {
  const manifest = JSON.parse(bytes);
  if (
    manifest?.schemaVersion !== 2 ||
    !Array.isArray(manifest.files) ||
    !Array.isArray(manifest.directories) ||
    !manifest.hashes ||
    typeof manifest.hashes !== "object" ||
    Array.isArray(manifest.hashes)
  )
    throw new Error("Invalid generated asset manifest");
  for (const name of [...manifest.files, ...manifest.directories])
    outputPath(name);
  if (
    new Set([...manifest.files, ...manifest.directories].map(identity)).size !==
      manifest.files.length + manifest.directories.length ||
    manifest.files.some(
      (name) =>
        !Object.hasOwn(manifest.hashes, name) ||
        !validHash(manifest.hashes[name]),
    ) ||
    Object.keys(manifest.hashes).length !== manifest.files.length
  )
    throw new Error("Invalid generated asset ownership entries");
  return manifest;
}

/** The current manifest is authoritative for every generated type, not just JavaScript. */
export function verifyGeneratedAssetManifest(outputDirectory) {
  const bytes = control(outputDirectory, GENERATED_ASSET_MANIFEST);
  if (!bytes) throw new Error("Missing generated asset ownership");
  const manifest = parseManifest(bytes, pathIdentity(outputDirectory));
  for (const name of manifest.files) {
    const path = inspectGeneratedAsset(outputDirectory, name);
    if (!path || sha256(readFileSync(path)) !== manifest.hashes[name])
      throw new Error(`Generated asset ownership mismatch: ${name}`);
  }
  return manifest;
}

function requirePublicReleasePaths(files) {
  if (!files.includes("index.html"))
    throw new Error(
      "Verified production build is missing its index.html entry",
    );
  // A distributed archive must remain unambiguous on case-insensitive filesystems.
  const identities = new Map();
  for (const name of files) {
    if (
      name.toLowerCase().startsWith(".vite/") ||
      name.toLowerCase() === ".vite"
    )
      throw new Error(`Production release contains build metadata: ${name}`);
    for (const path of [...parents(name), name]) {
      const identity = path.normalize("NFC").toUpperCase();
      if (identities.has(identity) && identities.get(identity) !== path)
        throw new Error(`Ambiguous production release path: ${path}`);
      identities.set(identity, path);
    }
    if (
      name
        .split("/")
        .some((part) =>
          /[<>*?"|]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(
            part,
          ),
        )
    )
      throw new Error(`Unsafe production release path: ${name}`);
  }
}

/** Read the publisher's current production controls without re-reading payload bytes. */
export function readProductionBuild(repository) {
  const root = realpathSync(repository);
  const outputDirectory = join(root, "deploy");
  const unavailable =
    "Verified production build required. Run npm run build from a clean source commit or with an approved source measurement.";
  const receiptBytes = control(outputDirectory, productionReleaseName);
  const attempt = control(outputDirectory, buildAttemptName);
  const manifestBytes = control(outputDirectory, GENERATED_ASSET_MANIFEST);
  if (!receiptBytes || !attempt || !manifestBytes || gitRoot(root) !== root)
    throw new Error(unavailable);
  const receipt = productionReceipt(receiptBytes);
  const manifestSha256 = sha256(manifestBytes);
  if (
    receipt?.schemaVersion !== 3 ||
    receipt.buildAttempt !== attempt.toString() ||
    receipt.manifestSha256 !== manifestSha256
  )
    throw new Error(unavailable);
  const manifest = parseManifest(manifestBytes, pathIdentity(outputDirectory));
  requirePublicReleasePaths(manifest.files);
  function assertCurrent() {
    if (
      !matchesReleaseSource(
        root,
        receipt.sourceRevision,
        receipt.sourceInputSha256,
      ) ||
      !receiptBytes.equals(
        control(outputDirectory, productionReleaseName) ?? Buffer.alloc(0),
      ) ||
      !manifestBytes.equals(
        control(outputDirectory, GENERATED_ASSET_MANIFEST) ?? Buffer.alloc(0),
      ) ||
      !attempt.equals(
        control(outputDirectory, buildAttemptName) ?? Buffer.alloc(0),
      )
    )
      throw new Error(`Source or build changed. ${unavailable}`);
  }
  assertCurrent();
  return {
    outputDirectory,
    manifest,
    sourceRevision: receipt.sourceRevision,
    sourceInputSha256: receipt.sourceInputSha256,
    manifestSha256,
    assertCurrent,
  };
}

/**
 * Own only bundler emissions and explicitly recorded copy writes. Prune unchanged
 * obsolete files after writers succeed; never discover ownership by scanning output.
 */
export function createGeneratedAssetCleanupPlugin({
  manifestName = GENERATED_ASSET_MANIFEST,
} = {}) {
  outputPath(manifestName);
  let configuration;
  let outputDirectory;
  let buildAttempt;
  let releaseRepository;
  let sourceRevision;
  let sourceInputSha256;
  let checkCopiedSource;
  let enabled = false;
  let active = false;
  let wroteBundle = false;
  let previous;
  let previousBytes;
  let legacyBytes;
  let identity;
  const previousHashes = new Map();
  const emitted = new Map();
  const emittedIdentities = new Set();
  const createdDirectories = new Set();

  function reserved(name) {
    const candidate = name.toLowerCase();
    return [
      manifestName,
      legacyManifestName,
      buildAttemptName,
      productionReleaseName,
    ].some(
      (metadata) =>
        candidate === metadata.toLowerCase() ||
        candidate.startsWith(metadata.toLowerCase() + "."),
    );
  }

  function record(name, bytes) {
    outputPath(name);
    if (reserved(name))
      throw new Error(
        `Generated asset collides with ownership metadata: ${name}`,
      );
    const expected = sha256(bytes);
    const candidate = identity(name);
    for (const [other, value] of emitted) {
      const otherIdentity = identity(other);
      if (
        candidate.startsWith(otherIdentity + "/") ||
        otherIdentity.startsWith(candidate + "/")
      )
        throw new Error(`Generated file/directory collision: ${name}`);
      if (other !== name && otherIdentity === candidate)
        throw new Error(`Generated asset path collision: ${name}`);
      if (other === name && value !== expected)
        throw new Error(`Generated asset writers disagree: ${name}`);
    }
    for (const parent of parents(name)) {
      if (!inspectGeneratedAsset(outputDirectory, parent, "directory"))
        createdDirectories.add(parent);
    }
    const existing = inspectGeneratedAsset(outputDirectory, name);
    if (existing) {
      const actual = sha256(readFileSync(existing));
      if (actual !== expected && actual !== previousHashes.get(candidate))
        throw new Error(
          `Refusing to overwrite unrelated or modified output: ${name}`,
        );
    }
    emitted.set(name, expected);
    emittedIdentities.add(candidate);
  }

  return {
    name: "webvowl-generated-asset-cleanup",
    apply: "build",
    api: {
      /** Record the copy producer's source path and original buffer before its write. */
      recordCopiedAsset(name, bytes, source) {
        if (active && enabled) {
          checkCopiedSource?.(source, bytes);
          record(name, bytes);
        }
        return bytes;
      },
    },
    configResolved(resolved) {
      configuration = resolved;
      outputDirectory = resolve(
        resolved.root ?? process.cwd(),
        resolved.build.outDir,
      );
      enabled = resolved.build.write !== false;
    },
    buildStart() {
      active = true;
      wroteBundle = false;
      emitted.clear();
      emittedIdentities.clear();
      previousHashes.clear();
      createdDirectories.clear();
      previous = { schemaVersion: 2, files: [], hashes: {}, directories: [] };
      previousBytes = undefined;
      legacyBytes = undefined;
      buildAttempt = undefined;
      releaseRepository = undefined;
      sourceRevision = undefined;
      sourceInputSha256 = undefined;
      checkCopiedSource = undefined;
      if (!enabled) return;
      if (
        configuration.command === "build" &&
        basename(outputDirectory) === "deploy"
      ) {
        const repository = gitRoot(configuration.root);
        if (repository && outputDirectory === join(repository, "deploy"))
          releaseRepository = repository;
        if (releaseRepository || control(outputDirectory, buildAttemptName)) {
          assertOwnedBuildControl(outputDirectory, productionReleaseName);
          // An attempt stays distinct even when two builds produce identical manifests.
          // A competing or failed build cannot resume the old production receipt.
          buildAttempt = randomUUID();
          writeBuildControl(outputDirectory, buildAttemptName, buildAttempt);
        }
        if (
          releaseRepository &&
          manifestName === GENERATED_ASSET_MANIFEST &&
          configuration.mode === "production" &&
          configuration.isProduction &&
          !configuration.build.watch &&
          !configuration.build.ssr &&
          !configuration.build.lib &&
          usesReleaseConfiguration(releaseRepository, configuration)
        ) {
          const approved = process.env[releaseSourceApproval];
          if (approved === undefined) {
            sourceRevision = cleanRevision(releaseRepository);
            if (sourceRevision)
              checkCopiedSource = createCopiedSourceCheck(
                releaseRepository,
                sourceRevision,
              );
          } else {
            if (!validHash(approved))
              throw new Error(
                `${releaseSourceApproval} must be a lowercase SHA-256 digest`,
              );
            const measured = measureReleaseSource(releaseRepository);
            if (approved !== measured.sourceInputSha256)
              throw new Error(
                "Approved release source digest does not match the current source",
              );
            sourceRevision = measured.sourceRevision;
            sourceInputSha256 = measured.sourceInputSha256;
            checkCopiedSource = createCopiedSourceCheck(
              releaseRepository,
              sourceRevision,
              measured,
            );
          }
        }
      }
      identity = pathIdentity(outputDirectory);
      previousBytes = control(outputDirectory, manifestName);
      if (previousBytes) {
        previous = parseManifest(previousBytes, identity);
      } else if (manifestName !== legacyManifestName) {
        legacyBytes = control(outputDirectory, legacyManifestName);
        if (!legacyBytes) return;
        const legacy = JSON.parse(legacyBytes);
        if (legacy?.schemaVersion !== 1 || !Array.isArray(legacy.files))
          throw new Error("Invalid legacy generated JavaScript manifest");
        // Only hash-proven, formerly supported JavaScript paths gain ownership.
        for (const name of legacy.files) {
          if (
            typeof name === "string" &&
            legacyJavaScript.test(name) &&
            validHash(legacy.hashes?.[name])
          ) {
            previous.files.push(name);
            previous.hashes[name] = legacy.hashes[name];
          }
        }
      }
      for (const name of previous.files)
        previousHashes.set(identity(name), previous.hashes[name]);
    },
    generateBundle: {
      order: "post",
      sequential: true,
      handler(_options, bundle, isWrite) {
        if (!enabled || !isWrite) return;
        for (const output of Object.values(bundle)) {
          const name = output.fileName;
          record(name, output.type === "chunk" ? output.code : output.source);
        }
      },
    },
    writeBundle: {
      order: "post",
      sequential: true,
      handler() {
        wroteBundle = enabled;
      },
    },
    renderError() {
      wroteBundle = false;
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler(error) {
        active = false;
        if (error || !outputDirectory || !wroteBundle) return;
        if (
          sourceInputSha256 &&
          !matchesReleaseSource(
            releaseRepository,
            sourceRevision,
            sourceInputSha256,
          )
        )
          throw new Error(
            "Approved release source changed during the production build",
          );
        if (
          buildAttempt &&
          control(outputDirectory, buildAttemptName)?.toString() !==
            buildAttempt
        )
          throw new Error(
            "Another build took ownership of the production output",
          );
        const current = control(outputDirectory, manifestName);
        if (
          (current === undefined) !== (previousBytes === undefined) ||
          (current && !current.equals(previousBytes))
        )
          throw new Error("Generated asset ownership changed during the build");
        const hashes = {};
        for (const name of [...emitted.keys()].sort()) {
          const expected = emitted.get(name);
          const path = inspectGeneratedAsset(outputDirectory, name);
          if (!path || sha256(readFileSync(path)) !== expected)
            throw new Error(`Missing or changed generated asset: ${name}`);
          Object.defineProperty(hashes, name, {
            value: expected,
            enumerable: true,
          });
        }
        const neededDirectories = new Map(
          [...emitted.keys()]
            .flatMap(parents)
            .map((name) => [identity(name), name]),
        );
        const ownedDirectories = new Map(
          [...previous.directories, ...createdDirectories].map((name) => [
            identity(name),
            name,
          ]),
        );
        const directories = [...neededDirectories]
          .filter(([key]) => ownedDirectories.has(key))
          .map(([, name]) => name)
          .sort();
        const manifest = {
          schemaVersion: 2,
          files: [...emitted.keys()].sort(),
          hashes,
          directories,
        };
        const manifestBytes = JSON.stringify(manifest, null, 2) + "\n";
        const temporaryName = `${manifestName}.${randomUUID()}.tmp`;
        ensureControlDirectory(outputDirectory, manifestName);
        const temporaryPath = join(outputDirectory, temporaryName);
        writeFileSync(temporaryPath, manifestBytes, {
          encoding: "utf8",
          flag: "wx",
        });
        const warn = (message) => this.warn?.(message);
        try {
          for (const name of previous.files) {
            if (emittedIdentities.has(identity(name))) continue;
            let path;
            try {
              path = inspectGeneratedAsset(outputDirectory, name);
            } catch {
              warn(`Preserved redirected generated asset: ${name}`);
              continue;
            }
            if (!path) continue;
            if (sha256(readFileSync(path)) !== previous.hashes[name]) {
              warn(`Preserved modified generated asset: ${name}`);
              continue;
            }
            // Recheck all components at the destructive boundary.
            unlinkSync(inspectGeneratedAsset(outputDirectory, name));
          }
          for (const name of [...ownedDirectories]
            .filter(([key]) => !neededDirectories.has(key))
            .map(([, name]) => name)
            .sort((a, b) => b.split("/").length - a.split("/").length)) {
            let path;
            try {
              path = inspectGeneratedAsset(outputDirectory, name, "directory");
            } catch {
              warn(`Preserved redirected generated directory: ${name}`);
              continue;
            }
            if (!path) continue;
            try {
              rmdirSync(path);
            } catch (error) {
              if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code))
                throw error;
            }
          }
          renameSync(temporaryPath, join(outputDirectory, manifestName));
        } catch (error) {
          if (inspectGeneratedAsset(outputDirectory, temporaryName))
            unlinkSync(temporaryPath);
          throw error;
        }
        if (legacyBytes) {
          try {
            const legacy = control(outputDirectory, legacyManifestName);
            if (legacy?.equals(legacyBytes))
              unlinkSync(join(outputDirectory, legacyManifestName));
            else warn("Preserved changed legacy generated JavaScript manifest");
          } catch {
            warn("Preserved redirected legacy generated JavaScript manifest");
          }
        }
        if (
          sourceRevision &&
          (sourceInputSha256 ||
            sourceRevision === cleanRevision(releaseRepository)) &&
          manifest.files.includes("index.html")
        ) {
          writeBuildControl(
            outputDirectory,
            productionReleaseName,
            JSON.stringify(
              {
                schemaVersion: 3,
                mode: configuration.mode,
                buildAttempt,
                sourceRevision,
                sourceInputSha256,
                manifestSha256: sha256(manifestBytes),
              },
              null,
              2,
            ) + "\n",
          );
        }
      },
    },
  };
}
