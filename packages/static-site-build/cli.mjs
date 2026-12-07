#!/usr/bin/env node
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { buildStaticSite } from "./index.mjs";

const usage = "Usage: build-static-site <approved-build-request.json>";

async function loadDriver(request) {
  const supplied = request.recipeDriver;
  if (typeof supplied !== "string" || !isAbsolute(supplied)) {
    throw new Error(
      "Select the approved driver's absolute, unlinked entry path.",
    );
  }
  const file = resolve(supplied);
  if ((await realpath(file)) !== file) {
    throw new Error(
      "Select the approved driver's absolute, unlinked entry path.",
    );
  }
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1) {
    throw new Error("The driver must be a regular file in approved custody.");
  }
  const observed = createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
  if (observed !== request.recipeSha256) {
    throw new Error("The driver differs from the approved recipe identity.");
  }
  const module = await import(pathToFileURL(file).href);
  if (typeof module.createDriver !== "function") {
    throw new Error("The approved module does not export createDriver.");
  }
  return module.createDriver(request);
}

async function run(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  if (args.length !== 1) throw new Error(usage);
  const request = JSON.parse(await readFile(args[0], "utf8"));
  const driver = await loadDriver(request);
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error("Build interrupted."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const candidate = await buildStaticSite(request, driver, {
      signal: controller.signal,
    });
    console.log(JSON.stringify(candidate, null, 2));
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error(`Production build refused: ${error.message}`);
  process.exitCode = 1;
}
