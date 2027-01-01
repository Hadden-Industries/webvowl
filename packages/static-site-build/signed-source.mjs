import { Buffer } from "node:buffer";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, parse } from "node:path";
import process from "node:process";
import { promisify, TextDecoder } from "node:util";

const execFileAsync = promisify(execFile);
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const sha256Fingerprint = /^SHA256:[A-Za-z0-9+/]{43}$/u;
const maxTreeEntryBytes = 4096;
const hostVariables = new Set(["SYSTEMROOT", "WINDIR"]);
const tempVariables = new Set(["TMP", "TEMP", "TMPDIR"]);
// Win32-OpenSSH's native startup uses ProgramData even for local -Y verification.
if (process.platform === "win32") hostVariables.add("PROGRAMDATA");
const emptySelection = { children: new Map(), selected: false };

function gitEnvironment(privateRoot) {
  const host = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => {
      const key = name.toUpperCase();
      return hostVariables.has(key) || (!privateRoot && tempVariables.has(key));
    }),
  );
  return {
    ...host,
    // Git and its SSH verifier must share the build's usable scratch directory.
    ...(privateRoot && {
      TMPDIR: privateRoot,
      TMP: privateRoot,
      TEMP: privateRoot,
    }),
    LC_ALL: "C",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PROTOCOL_FROM_USER: "0",
    GIT_ALLOW_PROTOCOL: "",
  };
}

function portableComponent(component) {
  const key = component.normalize("NFKC").toUpperCase().normalize("NFKC");
  if (
    !component ||
    /[<>:"/\\|?*\p{Cc}]/u.test(component) ||
    /[ .]$/u.test(component) ||
    /^(?:\.GIT|GIT~[1-9]\d*)$/u.test(key) ||
    /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9]) *(?:\.|$)/u.test(
      key,
    )
  ) {
    throw new Error(
      `Unsafe Git source path component: ${JSON.stringify(component)}`,
    );
  }
  return key;
}

function selectPaths(paths) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error("Provide an explicit list of source paths");
  }
  const root = { children: new Map(), selected: false };
  for (const path of paths) {
    if (typeof path !== "string" || !path.isWellFormed()) {
      throw new Error("Source paths must be well-formed strings");
    }
    let node = root;
    for (const component of path.split("/")) {
      portableComponent(component);
      if (!node.children.has(component)) {
        node.children.set(component, { children: new Map(), selected: false });
      }
      node = node.children.get(component);
    }
    node.selected = true;
  }
  return root;
}

class GitObjectReader {
  constructor(child, hashAlgorithm) {
    this.child = child;
    this.hashAlgorithm = hashAlgorithm;
    this.output = child.stdout[Symbol.asyncIterator]();
    this.pending = Buffer.alloc(0);
    child.stderr.resume();
    child.stdin.on("error", () => {});
    this.closed = new Promise((resolve) => {
      child.once("error", resolve);
      child.once("close", (code) => {
        resolve(
          code === 0
            ? undefined
            : new Error(`git cat-file exited with status ${code}`),
        );
      });
    });
  }

  async fill() {
    if (this.pending.length === 0) {
      const { value, done } = await this.output.next();
      if (done) {
        throw new Error("Unexpected end of Git object stream");
      }
      this.pending = value;
    }
  }

  async *read(oid, type) {
    await new Promise((resolve, reject) => {
      this.child.stdin.write(`${oid}\n`, (error) =>
        error ? reject(error) : resolve(),
      );
    });
    let header = "";
    for (;;) {
      await this.fill();
      const end = this.pending.indexOf(10);
      header += this.pending
        .subarray(0, end === -1 ? undefined : end)
        .toString("ascii");
      this.pending = this.pending.subarray(
        end === -1 ? this.pending.length : end + 1,
      );
      if (header.length > 128) {
        throw new Error("Malformed Git object header");
      }
      if (end !== -1) {
        break;
      }
    }
    const [actualOid, actualType, size, extra] = header.split(" ");
    const length = Number(size);
    if (
      actualOid !== oid ||
      actualType !== type ||
      extra !== undefined ||
      !/^\d+$/u.test(size) ||
      !Number.isSafeInteger(length)
    ) {
      throw new Error(`Expected Git ${type} object ${oid}, received ${header}`);
    }
    const objectHash = createHash(this.hashAlgorithm).update(
      `${type} ${size}\0`,
    );
    let remaining = length;
    while (remaining > 0) {
      await this.fill();
      const block = this.pending.subarray(0, remaining);
      remaining -= block.length;
      this.pending = this.pending.subarray(block.length);
      objectHash.update(block);
      yield block;
    }
    await this.fill();
    if (this.pending[0] !== 10 || objectHash.digest("hex") !== oid) {
      throw new Error(
        `Git ${type} object failed integrity verification: ${oid}`,
      );
    }
    this.pending = this.pending.subarray(1);
  }

  async close(complete) {
    if (complete) {
      this.child.stdin.end();
    } else {
      this.child.kill();
    }
    const error = await this.closed;
    if (complete && error) {
      throw error;
    }
  }
}

async function readCommitTree(reader, commit, oidLength) {
  let firstLine = "";
  let foundEnd = false;
  for await (const block of reader.read(commit, "commit")) {
    if (!foundEnd) {
      const end = block.indexOf(10);
      firstLine += block
        .subarray(0, end === -1 ? undefined : end)
        .toString("latin1");
      if (firstLine.length > oidLength + 5) {
        throw new Error(`Invalid Git tree header in commit ${commit}`);
      }
      foundEnd = end !== -1;
    }
  }
  if (
    !foundEnd ||
    !new RegExp(`^tree [0-9a-f]{${oidLength}}$`, "u").test(firstLine)
  ) {
    throw new Error(`Invalid Git tree header in commit ${commit}`);
  }
  return firstLine.slice(5);
}

async function* readTree(reader, oid) {
  let pending = Buffer.alloc(0);
  const oidBytes = oid.length / 2;
  for await (const block of reader.read(oid, "tree")) {
    pending = pending.length === 0 ? block : Buffer.concat([pending, block]);
    let start = 0;
    while (start < pending.length) {
      const delimiter = pending.indexOf(0, start);
      if (delimiter === -1 || delimiter + 1 + oidBytes > pending.length) {
        break;
      }
      if (delimiter - start > maxTreeEntryBytes) {
        throw new Error(`Overlong entry in Git tree object: ${oid}`);
      }
      const space = pending.indexOf(32, start);
      if (space <= start || space >= delimiter) {
        throw new Error(`Malformed Git tree object: ${oid}`);
      }
      const end = delimiter + 1 + oidBytes;
      yield {
        mode: pending.toString("latin1", start, space),
        name: pending.subarray(space + 1, delimiter),
        oid: pending.toString("hex", delimiter + 1, end),
      };
      start = end;
    }
    pending = pending.subarray(start);
    if (pending.length > maxTreeEntryBytes + oidBytes) {
      throw new Error(`Overlong entry in Git tree object: ${oid}`);
    }
  }
  if (pending.length !== 0) {
    throw new Error(`Incomplete Git tree object: ${oid}`);
  }
}

async function inspectTree(reader, oid, selection, parent, includeTree) {
  const entries = [];
  const found = new Set();
  const portableNames = new Set();
  for await (const entry of readTree(reader, oid)) {
    let name;
    try {
      name = utf8.decode(entry.name);
    } catch (error) {
      if (!includeTree) {
        continue;
      }
      throw new Error(`Invalid UTF-8 path in Git tree ${oid}`, {
        cause: error,
      });
    }
    const child = selection.children.get(name);
    if (!includeTree && !child) {
      continue;
    }
    const key = portableComponent(name);
    const path = parent ? `${parent}/${name}` : name;
    if (portableNames.has(key)) {
      throw new Error(`Colliding Git source path: ${path}`);
    }
    portableNames.add(key);
    found.add(name);
    if (
      entry.mode !== "40000" &&
      entry.mode !== "100644" &&
      entry.mode !== "100755"
    ) {
      throw new Error(`Unsupported Git source mode ${entry.mode} at ${path}`);
    }
    entries.push({ ...entry, path, selection: child ?? emptySelection });
  }
  for (const name of selection.children.keys()) {
    if (!found.has(name)) {
      throw new Error(
        `Selected path is missing from the commit: ${parent ? `${parent}/` : ""}${name}`,
      );
    }
  }
  return entries;
}

async function collectSource(
  reader,
  oid,
  selection,
  parent,
  includeTree,
  directories,
  blobs,
) {
  const entries = await inspectTree(
    reader,
    oid,
    selection,
    parent,
    includeTree,
  );
  for (const entry of entries) {
    if (entry.mode === "40000") {
      directories.push(entry.path);
      await collectSource(
        reader,
        entry.oid,
        entry.selection,
        entry.path,
        includeTree || entry.selection.selected,
        directories,
        blobs,
      );
    } else {
      if (entry.selection.children.size > 0) {
        throw new Error(`Selected source directory is a file: ${entry.path}`);
      }
      blobs.push({ oid: entry.oid, path: entry.path, mode: entry.mode });
    }
  }
}

async function writeBlob(reader, destination, entry) {
  const target = join(destination, ...entry.path.split("/"));
  const mode = entry.mode === "100755" ? 0o755 : 0o644;
  const hash = createHash("sha256");
  let size = 0;
  await writeFile(
    target,
    (async function* () {
      for await (const block of reader.read(entry.oid, "blob")) {
        hash.update(block);
        size += block.length;
        yield block;
      }
    })(),
    { flag: "wx", mode },
  );
  if (process.platform !== "win32") {
    await chmod(target, mode);
  }
  return {
    path: entry.path,
    mode: entry.mode,
    size,
    sha256: hash.digest("hex"),
  };
}

async function locateGitDirectory(git, repository) {
  // --resolve-git-dir accepts both a Git directory and a linked worktree's gitfile.
  try {
    return (
      await git(["rev-parse", "--resolve-git-dir", join(repository, ".git")])
    ).trimEnd();
  } catch {
    return (
      await git(["rev-parse", "--resolve-git-dir", repository])
    ).trimEnd();
  }
}

/** Locate the object store and every existing checkout that uses it. */
export async function protectedSourceLocations({ repository, gitExecutable }) {
  if (!isAbsolute(repository) || !isAbsolute(gitExecutable)) {
    throw new Error("Provide absolute Git source and executable paths.");
  }
  const source = await realpath(repository);
  const cwd = (await lstat(source)).isDirectory() ? source : dirname(source);
  const git = async (args) =>
    (
      await execFileAsync(gitExecutable, args, {
        cwd,
        env: gitEnvironment(),
        windowsHide: true,
      })
    ).stdout;
  const directory = await locateGitDirectory(git, source);
  const args = [`--git-dir=${directory}`, "--no-replace-objects"];
  const commonDirectory = (
    await git([
      ...args,
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ])
  ).trim();
  const listing = await git([...args, "worktree", "list", "--porcelain", "-z"]);
  const locations = new Set([
    source,
    await realpath(directory),
    await realpath(commonDirectory),
  ]);
  for (const record of listing.split("\0")) {
    if (!record.startsWith("worktree ")) continue;
    try {
      locations.add(await realpath(record.slice("worktree ".length)));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return locations;
}

/**
 * Materialize an allowlisted subset of a signed Git commit into a private attempt.
 * The attempt owner must discard it if materialization fails.
 */
export async function materializeSignedSource(
  {
    repository,
    commit,
    paths,
    gitExecutable,
    allowedSignersFile,
    signingProgram,
    sourceSigners,
  },
  destination,
  privateRoot,
) {
  for (const [label, path] of Object.entries({
    repository,
    destination,
    ...(privateRoot !== undefined && { privateRoot }),
    gitExecutable,
    allowedSignersFile,
    signingProgram,
  })) {
    if (
      typeof path !== "string" ||
      !isAbsolute(path) ||
      (process.platform === "win32" && parse(path).root.length === 1)
    ) {
      throw new Error(`${label} must be an absolute path`);
    }
  }
  if (
    typeof commit !== "string" ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit)
  ) {
    throw new Error("Source commit must be a full lowercase Git object ID");
  }
  if (
    !Array.isArray(sourceSigners) ||
    sourceSigners.length === 0 ||
    !sourceSigners.every(
      (signer) => typeof signer === "string" && sha256Fingerprint.test(signer),
    )
  ) {
    throw new Error("Provide approved SSH signing key fingerprints");
  }
  const approvedSigners = new Set(sourceSigners);
  const selection = selectPaths(paths);
  if (
    !(await lstat(destination)).isDirectory() ||
    (await readdir(destination)).length !== 0
  ) {
    throw new Error("Source destination must be an existing empty directory");
  }
  const options = {
    cwd: destination,
    env: gitEnvironment(privateRoot),
    windowsHide: true,
  };
  const git = async (args) =>
    (await execFileAsync(gitExecutable, args, options)).stdout;
  const gitDir = await locateGitDirectory(git, repository);
  const gitArgs = [`--git-dir=${gitDir}`, "--no-replace-objects"];
  const hashAlgorithm = (
    await git([...gitArgs, "rev-parse", "--show-object-format"])
  ).trim();
  if (
    (hashAlgorithm === "sha1" ? 40 : hashAlgorithm === "sha256" ? 64 : 0) !==
    commit.length
  ) {
    throw new Error(
      "Source commit does not match the repository's Git object format",
    );
  }

  const reader = new GitObjectReader(
    spawn(gitExecutable, [...gitArgs, "cat-file", "--batch"], options),
    hashAlgorithm,
  );
  let complete = false;
  try {
    const tree = await readCommitTree(reader, commit, commit.length);
    // Disable other signature backends even when the repository declares a program.
    const disabledSigner = join(destination, "disabled-signature-backend");
    const verification = await execFileAsync(
      gitExecutable,
      [
        ...gitArgs,
        "-c",
        `gpg.ssh.allowedSignersFile=${allowedSignersFile}`,
        "-c",
        `gpg.ssh.program=${signingProgram}`,
        "-c",
        "gpg.format=ssh",
        "-c",
        `gpg.openpgp.program=${disabledSigner}`,
        "-c",
        `gpg.x509.program=${disabledSigner}`,
        "log",
        "--no-walk",
        "--no-notes",
        "--no-decorate",
        "--no-color",
        "--no-show-signature",
        "--format=%H%x00%T%x00%G?%x00%GF%x00%GG",
        commit,
        "--",
      ],
      options,
    );
    const [verifiedCommit, verifiedTree, signature, signer, signatureReport] =
      verification.stdout.trimEnd().split("\0");
    if (
      verifiedCommit !== commit ||
      verifiedTree !== tree ||
      signature !== "G" ||
      !approvedSigners.has(signer)
    ) {
      const diagnostic = (signatureReport || verification.stderr).trim();
      throw new Error(
        `Source commit does not have a trusted approved SSH signature (Git status ${signature ?? "missing"}): ${commit}${diagnostic ? "\n" + diagnostic : ""}`,
      );
    }

    const directories = [];
    const blobs = [];
    await collectSource(reader, tree, selection, "", false, directories, blobs);
    for (const path of directories) {
      await mkdir(join(destination, ...path.split("/")), { mode: 0o700 });
    }
    blobs.sort((left, right) =>
      left.path < right.path ? -1 : Number(left.path > right.path),
    );
    const files = [];
    for (const entry of blobs) {
      files.push(await writeBlob(reader, destination, entry));
    }
    const sourceSha256 = createHash("sha256")
      // eslint-disable-next-line json-quality/no-json-stringify-identity -- Hash the ordered inventory with fixed fields and path order.
      .update(JSON.stringify(files))
      .digest("hex");
    complete = true;
    return { commit, signer, files, sourceSha256 };
  } finally {
    await reader.close(complete);
  }
}
