/** Read-only measurement of the source inputs owned by the production build. */
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  git,
  hashOwned,
  isInside,
  nulRecords,
  safePath,
  sha256,
} from "./dependency-graph.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const sourceRoots = ["src", "packages/vowl", "util", "tooling"];
const installedOrGenerated = new Set([
  ".git",
  "node_modules",
  ".venv",
  "__pycache__",
]);
const sourceEnvironmentName = /^\.env(?:\.production)?(?:\.local)?$/u;
export const releaseSourceApproval = "WEBVOWL_APPROVED_SOURCE_SHA256";

function sourcePath(path) {
  return (
    path !== "deploy" &&
    !path.startsWith("deploy/") &&
    !/^webvowl[^/]*\.zip$/u.test(path) &&
    !path.split("/").some((part) => installedOrGenerated.has(part))
  );
}

function physicalSourcePaths(root) {
  const paths = [];
  const visit = (folder) => {
    let entries;
    try {
      const path = join(root, folder);
      if (!lstatSync(path).isDirectory())
        throw new Error(`Redirected release source directory: ${folder}`);
      entries = readdirSync(path, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (installedOrGenerated.has(entry.name)) continue;
      const path = safePath(`${folder}/${entry.name}`);
      if (entry.isSymbolicLink())
        throw new Error(`Redirected release source path: ${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) paths.push(path);
      else throw new Error(`Non-file release source input: ${path}`);
    }
  };
  for (const folder of sourceRoots) visit(folder);
  for (const { name } of readdirSync(root, { withFileTypes: true })) {
    if (sourceEnvironmentName.test(name)) paths.push(name);
  }
  return paths;
}

function viteEnvironment() {
  return Object.keys(process.env)
    .filter((name) => name.startsWith("VITE_") && name !== "VITE_USER_NODE_ENV")
    .sort()
    .map((name) => [name, process.env[name]]);
}

const committedPaths = (root, revision) =>
  nulRecords(git(root, ["ls-tree", "-r", "--name-only", "-z", revision], true));

/** Compare the copy tool's actual buffer with the selected committed or measured input. */
export function createCopiedSourceCheck(repository, revision, measurement) {
  const expected = new Map();
  if (measurement) {
    for (const { path, sha256: digest } of measurement.files)
      if (digest !== null) expected.set(path, digest);
  } else {
    const tree = nulRecords(
      git(repository, ["ls-tree", "-r", "-z", revision], true),
    );
    for (const record of tree) {
      const separator = record.indexOf("\t");
      const [mode, type, blob] = record.slice(0, separator).split(" ");
      if ((mode === "100644" || mode === "100755") && type === "blob")
        expected.set(record.slice(separator + 1), blob);
    }
  }
  return (source, bytes) => {
    if (
      typeof source !== "string" ||
      !isAbsolute(source) ||
      !isInside(repository, source)
    )
      throw new Error(
        "Copied source must identify the original file inside the release repository",
      );
    const name = safePath(relative(repository, source).split(sep).join("/"));
    const digest = expected.get(name);
    if (!digest)
      throw new Error(
        `Copied source was outside the selected release inputs: ${name}`,
      );
    const observed = measurement
      ? sha256(bytes)
      : git(
          repository,
          ["hash-object", "-t", "blob", "--no-filters", "--stdin"],
          false,
          { input: bytes },
        ).trim();
    if (observed !== digest)
      throw new Error(
        `Copied source bytes differ from the selected release input: ${name}`,
      );
  };
}

/** A clean Git status omits ignored source files and can hide flagged index entries. */
export function allProductionInputsAreCommitted(root, revision) {
  if (viteEnvironment().length) return false;
  const tracked = new Set(committedPaths(root, revision));
  if (physicalSourcePaths(root).some((path) => !tracked.has(path)))
    return false;
  return !nulRecords(git(root, ["ls-files", "-v", "-z"], true)).some((record) =>
    /^[a-zS] /u.test(record),
  );
}

/**
 * Hash working file bytes, including staged additions, deleted HEAD paths and
 * ignored assets under the configured source roots. Git storage is read only.
 */
export function measureReleaseSource(repository) {
  const root = realpathSync.native(repository);
  const top = git(root, ["rev-parse", "--show-toplevel"]).trim();
  if (root !== realpathSync.native(top))
    throw new Error("Wrong release repository root");
  const sourceRevision = git(root, [
    "rev-parse",
    "--verify",
    "HEAD^{commit}",
  ]).trim();
  const paths = new Set([
    ...committedPaths(root, sourceRevision),
    ...nulRecords(
      git(
        root,
        ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        true,
      ),
    ),
    ...physicalSourcePaths(root),
  ]);
  const buffer = Buffer.alloc(64 * 1024);
  const identities = new Set();
  const files = [...paths]
    .filter(sourcePath)
    .sort()
    .map((path) => {
      const identity = safePath(path).normalize("NFC").toUpperCase();
      if (identities.has(identity))
        throw new Error(`Ambiguous release source path: ${path}`);
      identities.add(identity);
      try {
        return { path, sha256: hashOwned(root, path, buffer) };
      } catch (error) {
        if (error.code === "ENOENT") return { path, sha256: null };
        throw error;
      }
    });
  if (
    sourceRevision !==
    git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).trim()
  )
    throw new Error("Release source revision changed during measurement");
  const measurement = {
    schemaVersion: 1,
    sourceRevision,
    // The review output binds the environment without printing its values.
    viteEnvironmentSha256: sha256(JSON.stringify(viteEnvironment())),
    files,
  };
  return {
    ...measurement,
    sourceInputSha256: sha256(JSON.stringify(measurement)),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    const { values } = parseArgs({
      options: { repository: { type: "string" } },
    });
    const repository = values.repository ?? resolve(dirname(scriptPath), "..");
    console.log(JSON.stringify(measureReleaseSource(repository), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
