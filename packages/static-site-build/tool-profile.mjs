import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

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
