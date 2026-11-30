import { createHash } from "node:crypto";
import {
  constants,
  createWriteStream,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { chmod, mkdir, mkdtemp, open, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";

import canonicalize from "canonicalize";

import {
  isInside,
  locateOwnedFile,
  safePath,
  sameFileVersion,
  sha256,
  startReadOnlyGit,
} from "./dependency-graph.mjs";
import {
  cleanReleaseRevision,
  committedCompilerInputs,
  matchesReleaseSource,
  measureReleaseSource,
  releaseSourceApproval,
} from "./releaseSource.mjs";

const readFlags =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

function projectPath(root, path) {
  return relative(root, path).split(sep).join("/");
}

async function captureFile(repository, name, destination, signal) {
  const { target, version } = locateOwnedFile(repository, name);
  const input = await open(target, readFlags);
  const hash = createHash("sha256");
  let size = 0n;
  const changed = () =>
    new Error(`Compiler source changed while being captured: ${name}`);
  try {
    if (!sameFileVersion(version, await input.stat({ bigint: true })))
      throw changed();
    await pipeline(
      input.createReadStream({ autoClose: false }),
      async function* measure(chunks) {
        for await (const chunk of chunks) {
          size += BigInt(chunk.byteLength);
          if (size > version.size) throw changed();
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
      { signal },
    );
    if (
      size !== version.size ||
      !sameFileVersion(version, await input.stat({ bigint: true })) ||
      !sameFileVersion(version, locateOwnedFile(repository, name).version)
    )
      throw changed();
    return hash.digest("hex");
  } finally {
    await input.close();
  }
}

function compilerInputDigest(hashes) {
  const records = [...hashes.keys()]
    .sort()
    .map((path) => [path, hashes.get(path)]);
  return sha256(`webvowl/compiler-inputs/v1\n${canonicalize(records)}`);
}

async function verifyCapturedGitFiles(repository, directory, expected, signal) {
  const child = startReadOnlyGit(
    repository,
    ["hash-object", "--no-filters", "--stdin-paths"],
    signal,
  );
  const output = [];
  let diagnostic = "";
  let error;
  child.stdout.setEncoding("utf8").on("data", (chunk) => output.push(chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(0, 2048);
  });
  child.on("error", (failure) => {
    error = failure;
  });
  child.stdin.on("error", (failure) => {
    error = failure;
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.stdin.end(
    [...expected.keys()].map((name) => join(directory, name)).join("\n") + "\n",
  );
  const status = await closed;
  signal?.throwIfAborted();
  if (error || status !== 0)
    throw new Error(
      `Git could not verify the captured compiler inputs: ${diagnostic.trim() || error?.message || status}`,
    );
  const objects = output.join("").trim().split(/\r?\n/u);
  if (objects.length !== expected.size)
    throw new Error("Git did not verify every captured compiler source file");
  let index = 0;
  for (const [name, blob] of expected) {
    if (objects[index++] !== blob)
      throw new Error(
        `Compiler source differs from the selected Git blob: ${name}`,
      );
  }
}

function selectedInstallationLinks(directory) {
  const lockPath = join(directory, "package-lock.json");
  if (!existsSync(lockPath)) {
    if (existsSync(join(directory, "package.json")))
      throw new Error(
        "Captured compiler package declarations require their npm lock",
      );
    return new Map();
  }
  const readJson = (name) =>
    JSON.parse(readFileSync(join(directory, name), "utf8"));
  const { packages } = readJson("package-lock.json");
  const manifest = readJson("package.json");
  const dependencyFields = [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ];
  for (const field of ["name", "version", "workspaces", ...dependencyFields]) {
    if (!isDeepStrictEqual(manifest[field], packages[""]?.[field]))
      throw new Error(
        `Captured package declaration differs from its lock: ${field}`,
      );
  }
  const workspaces = manifest.workspaces?.packages ?? manifest.workspaces ?? [];
  const declared = new Set(workspaces);
  for (const field of dependencyFields) {
    for (const reference of Object.values(manifest[field] ?? {})) {
      if (reference.startsWith("file:"))
        declared.add(
          projectPath(
            directory,
            resolve(directory, reference.slice("file:".length)),
          ),
        );
    }
  }
  const local = new Map();
  for (const [installation, entry] of Object.entries(packages)) {
    if (!entry.link) continue;
    const target = safePath(entry.resolved);
    if (!declared.has(target))
      throw new Error(
        `Local compiler package lacks a captured declaration: ${installation}`,
      );
    const descriptor = readJson(`${target}/package.json`);
    const pinned = packages[target];
    if (
      !pinned ||
      (pinned.name && pinned.name !== descriptor.name) ||
      ["version", ...dependencyFields].some(
        (field) => !isDeepStrictEqual(descriptor[field], pinned[field]),
      )
    )
      throw new Error(
        `Captured local compiler package differs from its lock: ${target}`,
      );
    local.set(safePath(installation), target);
  }
  return local;
}

/** Link locked packages, rebasing workspace and local-file packages into the snapshot. */
async function connectInstallation(repository, directory, signal) {
  const installation = join(repository, "node_modules");
  // Vite's config loader keeps its generated module inside the private installation.
  await mkdir(join(directory, "node_modules"));
  const localLinks = selectedInstallationLinks(directory);
  const installedRoots = new Set();
  const installationOwners = new Set([""]);

  async function linkPackage(original, target) {
    signal?.throwIfAborted();
    const resolved = realpathSync.native(original);
    if (!isInside(repository, resolved) || !lstatSync(resolved).isDirectory())
      throw new Error(
        `Compiler package redirects outside its installation: ${projectPath(repository, original)}`,
      );
    const name = projectPath(repository, resolved);
    const installationPath = projectPath(repository, original);
    const locked = localLinks.get(installationPath);
    const installed = name.split("/").includes("node_modules");
    if (locked !== undefined ? locked !== name : !installed)
      throw new Error(
        `Compiler package link differs from the captured lock: ${installationPath}`,
      );
    if (locked !== undefined) localLinks.delete(installationPath);
    const destination = installed ? resolved : join(directory, safePath(name));
    if (!existsSync(destination) || !lstatSync(destination).isDirectory())
      throw new Error(`Compiler package lacks a captured workspace: ${name}`);
    if (installed) installedRoots.add(resolved);
    else installationOwners.add(name);
    await symlink(
      destination,
      target,
      process.platform === "win32" ? "junction" : "dir",
    );
  }

  for (const owner of installationOwners) {
    const from = owner ? join(repository, owner, "node_modules") : installation;
    if (!existsSync(from)) continue;
    if (!lstatSync(from).isDirectory())
      throw new Error(`Compiler installation is redirected: ${from}`);
    const to = join(directory, owner, "node_modules");
    await mkdir(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (
        entry.name.startsWith(".") ||
        (!entry.isDirectory() && !entry.isSymbolicLink())
      )
        continue;
      const packageSource = join(from, entry.name);
      const packageTarget = join(to, entry.name);
      if (!entry.name.startsWith("@")) {
        await linkPackage(packageSource, packageTarget);
        continue;
      }
      if (!entry.isDirectory())
        throw new Error(`Compiler scope is redirected: ${entry.name}`);
      await mkdir(packageTarget);
      for (const scoped of readdirSync(packageSource, { withFileTypes: true }))
        if (scoped.isDirectory() || scoped.isSymbolicLink())
          await linkPackage(
            join(packageSource, scoped.name),
            join(packageTarget, scoped.name),
          );
    }
  }
  if (localLinks.size)
    throw new Error(
      `Captured compiler package is not installed: ${localLinks.keys().next().value}`,
    );
  return installedRoots;
}

/** Create a private, read-only tree of the exact selected compiler inputs. */
export async function captureProductionSource(
  repository,
  approved = process.env[releaseSourceApproval],
  { signal } = {},
) {
  signal?.throwIfAborted();
  const root = realpathSync.native(repository);
  let sourceRevision;
  let sourceInputSha256;
  let expected;
  if (approved === undefined) {
    sourceRevision = cleanReleaseRevision(root);
    if (!sourceRevision) return undefined;
    expected = committedCompilerInputs(root, sourceRevision);
  } else {
    if (!/^[a-f0-9]{64}$/u.test(approved))
      throw new Error(
        `${releaseSourceApproval} must be a lowercase SHA-256 digest`,
      );
    const measured = measureReleaseSource(root);
    if (approved !== measured.sourceInputSha256)
      throw new Error(
        "Approved release source digest does not match the current source",
      );
    ({ sourceRevision, sourceInputSha256 } = measured);
    expected = new Map(
      measured.files
        .filter(({ sha256 }) => sha256 !== null)
        .map(({ path, sha256 }) => [path, sha256]),
    );
  }

  const directory = await mkdtemp(
    join(realpathSync.native(tmpdir()), "webvowl-compiler-source-"),
  );
  const hashes = new Map();
  const folders = new Set([directory]);
  const readOnlyFiles = [];
  const readOnlyFolders = [];
  let active = true;
  async function cleanup() {
    for (const folder of readOnlyFolders.reverse()) await chmod(folder, 0o700);
    for (const file of readOnlyFiles) await chmod(file, 0o600);
    await rm(directory, { recursive: true, force: true });
  }
  try {
    for (const [name, accepted] of expected) {
      signal?.throwIfAborted();
      const destination = join(directory, safePath(name));
      for (
        let folder = dirname(destination);
        !folders.has(folder);
        folder = dirname(folder)
      )
        folders.add(folder);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      const digest = await captureFile(root, name, destination, signal);
      if (sourceInputSha256 && digest !== accepted)
        throw new Error(
          `Compiler source differs from the approved measurement: ${name}`,
        );
      hashes.set(name, digest);
    }
    const compilerInputSha256 = compilerInputDigest(hashes);
    if (sourceInputSha256) {
      if (compilerInputSha256 !== compilerInputDigest(expected))
        throw new Error(
          "Captured compiler inventory differs from the approved measurement",
        );
    } else {
      // The input-sized Git read has no elapsed-work deadline and never writes the index.
      await verifyCapturedGitFiles(root, directory, expected, signal);
    }
    const installedRoots = await connectInstallation(root, directory, signal);
    for (const name of hashes.keys()) {
      signal?.throwIfAborted();
      const path = join(directory, name);
      await chmod(path, 0o400);
      readOnlyFiles.push(path);
    }
    for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
      signal?.throwIfAborted();
      await chmod(folder, 0o500);
      readOnlyFolders.push(folder);
    }
    signal?.throwIfAborted();

    const source = Object.freeze({
      repository: root,
      directory,
      sourceRevision,
      sourceInputSha256,
      compilerInputSha256,
      assertCurrent() {
        if (!matchesReleaseSource(root, sourceRevision, sourceInputSha256))
          throw new Error(
            "Approved release source changed during the production build",
          );
      },
      verifyCopy(path, bytes) {
        if (
          typeof path !== "string" ||
          !isAbsolute(path) ||
          !isInside(directory, path)
        )
          throw new Error(
            "Copied source must identify a captured compiler input",
          );
        const name = projectPath(directory, path);
        if (hashes.get(name) !== sha256(bytes))
          throw new Error(
            `Copied source differs from the captured compiler input: ${name}`,
          );
      },
      assertCompilerInput(id) {
        const path = id.split(/[?#]/u, 1)[0];
        if (!isAbsolute(path)) return;
        const actual = realpathSync.native(path);
        if (hashes.has(projectPath(directory, actual))) return actual;
        if (folders.has(actual)) return;
        for (
          let folder = actual;
          dirname(folder) !== folder;
          folder = dirname(folder)
        )
          if (installedRoots.has(folder)) return;
        throw new Error(
          `Compiler input is outside the captured project and its package installation: ${path}`,
        );
      },
      verifyCompilerAsset(path, bytes) {
        const actual = source.assertCompilerInput(path);
        if (
          actual &&
          hashes.get(projectPath(directory, actual)) !== sha256(bytes)
        )
          throw new Error(
            `Compiler asset differs from the captured input: ${path}`,
          );
      },
      async cleanup() {
        if (!active) return;
        active = false;
        await cleanup();
      },
    });
    return source;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
