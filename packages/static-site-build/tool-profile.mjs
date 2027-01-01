import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Hash each relative name and its exact bytes in a pinned tool installation. */
export async function toolDirectorySha256(directory) {
  if (
    !isAbsolute(directory) ||
    (await realpath(directory)) !== resolve(directory)
  ) {
    throw new Error(
      "A tool installation must have an absolute, unlinked path.",
    );
  }
  const files = [];
  const pending = [""];
  while (pending.length) {
    const folder = pending.pop();
    for (const entry of await readdir(join(directory, folder), {
      withFileTypes: true,
    })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) files.push(path);
      else
        throw new Error(
          `Unexpected link or special file in tool installation: ${path}`,
        );
    }
  }
  files.sort((left, right) =>
    Buffer.compare(Buffer.from(left), Buffer.from(right)),
  );
  const digest = createHash("sha256");
  for (const path of files) {
    const file = createHash("sha256");
    for await (const bytes of createReadStream(join(directory, path)))
      file.update(bytes);
    digest.update(path + "\0" + file.digest("hex") + "\0");
  }
  return digest.digest("hex");
}

/** Hash each effective package in a native Node runtime dependency closure. */
export async function nodeDependencySha256(entry, moduleUrl) {
  const pending = [[entry, createRequire(moduleUrl)]];
  const seen = new Set();
  const identities = [];
  while (pending.length) {
    const [name, require] = pending.pop();
    const manifest = await realpath(require.resolve(name + "/package.json"));
    if (seen.has(manifest)) continue;
    seen.add(manifest);
    const metadata = JSON.parse(await readFile(manifest, "utf8"));
    const digest = await toolDirectorySha256(dirname(manifest));
    identities.push(`${name}\0${metadata.version}\0${digest}\0`);
    const resolveDependency = createRequire(manifest);
    for (const dependency of Object.keys(metadata.dependencies ?? {})) {
      pending.push([dependency, resolveDependency]);
    }
  }
  return createHash("sha256").update(identities.sort().join("")).digest("hex");
}
