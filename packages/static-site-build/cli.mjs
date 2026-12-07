#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";

import { buildStaticSite } from "./index.mjs";

const usage = "Usage: build-static-site <approved-build-request.json>";

async function run(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  if (args.length !== 1) throw new Error(usage);
  const request = JSON.parse(await readFile(args[0], "utf8"));
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error("Build interrupted."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    const candidate = await buildStaticSite(request, {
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
