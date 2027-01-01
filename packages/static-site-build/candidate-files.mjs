import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";

const privateFiles = new Set([
  "release-manifest.json",
  "release-evidence.json",
  "release-attestation.jsonl",
  "product-evidence",
]);

const windowsDevice =
  /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/i;
const revisionFields = [
  "dev",
  "ino",
  "mode",
  "nlink",
  "size",
  "mtimeNs",
  "ctimeNs",
];

function nameKey(path) {
  // Fold each code point independently to avoid context-sensitive lowercasing.
  return Array.from(path.normalize("NFC"), (character) => {
    if (character === "ı") return character;
    if (character === "ẞ") return "ss";
    return character.toUpperCase().toLowerCase();
  }).join("");
}

function validatePath(path, aliases) {
  if (typeof path !== "string" || Buffer.from(path).toString("utf8") !== path) {
    throw new Error("Public paths must be valid UTF-8 strings");
  }
  let prefix = "";
  for (const segment of path.split("/")) {
    const stem = segment.split(".")[0].trimEnd();
    if (
      !segment ||
      /[<>:"\\|?*\p{Cc}]/u.test(segment) ||
      /[. ]$/.test(segment) ||
      windowsDevice.test(stem)
    ) {
      throw new Error(`Unsafe public path ${JSON.stringify(path)}`);
    }
    if (!prefix && privateFiles.has(nameKey(segment))) {
      throw new Error(
        `Reserved protocol sidecar in public path ${JSON.stringify(path)}`,
      );
    }
    prefix = prefix ? `${prefix}/${segment}` : segment;
    const key = nameKey(prefix);
    const previous = aliases.get(key);
    if (previous !== undefined && previous !== prefix) {
      throw new Error(
        `Public path collision between ${JSON.stringify(previous)} and ${JSON.stringify(prefix)}`,
      );
    }
    aliases.set(key, prefix);
  }
}

function indexDeclarations(declarations) {
  if (!Array.isArray(declarations) || declarations.length === 0) {
    throw new Error("Expected at least one public file declaration");
  }
  const entries = new Map();
  const aliases = new Map();
  for (const {
    path,
    contentType,
    contentEncoding,
    contentDisposition,
    cacheClass,
    references,
  } of declarations) {
    validatePath(path, aliases);
    if (entries.has(path)) {
      throw new Error(
        `Duplicate public file declaration ${JSON.stringify(path)}`,
      );
    }
    if (
      !Array.isArray(references) ||
      new Set(references).size !== references.length
    ) {
      throw new Error(
        `Expected unique public references for ${JSON.stringify(path)}`,
      );
    }
    entries.set(path, {
      contentType,
      contentEncoding,
      contentDisposition,
      cacheClass,
      references: [...references],
    });
  }
  for (const [path, { references }] of entries) {
    for (const reference of references) {
      if (!entries.has(reference)) {
        throw new Error(
          `Public file ${JSON.stringify(path)} references absent member ${JSON.stringify(reference)}`,
        );
      }
    }
  }
  return entries;
}

async function observeTree(root) {
  const rootStat = await lstat(root, { bigint: true });
  if (!rootStat.isDirectory() || (await realpath(root)) !== root) {
    throw new Error("Expected an unlinked public root directory");
  }
  const directories = new Map([["", rootStat]]);
  const files = new Map();
  const aliases = new Map();
  const pending = [""];
  while (pending.length) {
    const parent = pending.pop();
    for (const bytes of await readdir(join(root, parent), {
      encoding: "buffer",
    })) {
      const name = bytes.toString("utf8");
      if (!Buffer.from(name).equals(bytes)) {
        throw new Error(
          "Public tree contains a filename that is not valid UTF-8",
        );
      }
      const path = parent ? `${parent}/${name}` : name;
      validatePath(path, aliases);
      const stat = await lstat(join(root, path), { bigint: true });
      if (stat.isDirectory()) {
        directories.set(path, stat);
        pending.push(path);
      } else if (stat.isFile() && stat.nlink === 1n) {
        files.set(path, stat);
      } else {
        throw new Error(
          `Expected a single regular public file at ${JSON.stringify(path)}`,
        );
      }
    }
  }
  return { directories, files };
}

function sameRevision(before, after, compareChangeTime = true) {
  return (
    after !== undefined &&
    revisionFields.every(
      (field) =>
        (!compareChangeTime && field === "ctimeNs") ||
        before[field] === after[field],
    )
  );
}

function sameInventory(before, after) {
  return (
    before.size === after.size &&
    Array.from(before).every(([path, stat]) =>
      sameRevision(stat, after.get(path)),
    )
  );
}

async function hashFile(root, path, expected) {
  if (expected.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      `Public file exceeds the manifest size limit at ${JSON.stringify(path)}`,
    );
  }
  const flags =
    constants.O_RDONLY |
    (constants.O_NOFOLLOW ?? 0) |
    (constants.O_NONBLOCK ?? 0);
  const handle = await open(join(root, path), flags);
  try {
    const before = await handle.stat({ bigint: true });
    // Windows can expose different change times through a path and an open handle.
    if (!sameRevision(expected, before, process.platform !== "win32")) {
      throw new Error(
        `Public file changed before hashing ${JSON.stringify(path)}`,
      );
    }
    const hash = createHash("sha256");
    let bytesRead = 0n;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk);
      bytesRead += BigInt(chunk.length);
    }
    const after = await handle.stat({ bigint: true });
    if (bytesRead !== before.size || !sameRevision(before, after)) {
      throw new Error(
        `Public file changed while hashing ${JSON.stringify(path)}`,
      );
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}

export async function inventoryPublicFiles(publicRoot, declarations) {
  const root = resolve(publicRoot);
  const entries = indexDeclarations(declarations);
  const before = await observeTree(root);
  for (const path of before.files.keys()) {
    if (!entries.has(path))
      throw new Error(`Undeclared public file ${JSON.stringify(path)}`);
  }
  const paths = Array.from(entries.keys()).sort((left, right) =>
    Buffer.compare(Buffer.from(left), Buffer.from(right)),
  );
  const members = [];
  for (const path of paths) {
    const stat = before.files.get(path);
    if (!stat)
      throw new Error(`Missing declared public file ${JSON.stringify(path)}`);
    const sha256 = await hashFile(root, path, stat);
    members.push({
      path,
      size: Number(stat.size),
      sha256,
      ...entries.get(path),
    });
  }
  const after = await observeTree(root);
  if (
    !sameInventory(before.files, after.files) ||
    !sameInventory(before.directories, after.directories)
  ) {
    throw new Error("The public snapshot changed during inventory");
  }
  return members;
}
