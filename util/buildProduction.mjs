import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { sameFileVersion } from "./dependency-graph.mjs";
import { captureProductionSource } from "./releaseBuildSource.mjs";

const script = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(script), "..");
let buildActive = false;

async function publishReceipt(source, completedOutput, signal) {
  signal.throwIfAborted();
  const { buildAttempt, manifestSha256 } = completedOutput();
  const receipt = {
    schemaVersion: 5,
    mode: "production",
    buildAttempt,
    sourceRevision: source.sourceRevision,
    sourceInputSha256: source.sourceInputSha256,
    compilerInputSha256: source.compilerInputSha256,
    manifestSha256,
  };
  const path = join(
    source.repository,
    "deploy",
    ".vite",
    "webvowl-production-release.json",
  );
  const bytes = Buffer.from(JSON.stringify(receipt, null, 2) + "\n");
  await setImmediate();
  signal.throwIfAborted();
  source.assertCurrent();
  completedOutput();
  signal.throwIfAborted();

  // Keep the candidate private until validation has settled, then replace synchronously.
  const temporary = `${path}.${randomUUID()}.tmp`;
  const file = openSync(temporary, "wx+", 0o600);
  try {
    let written;
    try {
      writeFileSync(file, bytes);
      written = fstatSync(file, { bigint: true });
      const readback = Buffer.alloc(bytes.length);
      if (
        written.size !== BigInt(bytes.length) ||
        readSync(file, readback, 0, readback.length, 0) !== bytes.length ||
        !readback.equals(bytes)
      )
        throw new Error("Production receipt bytes changed before publication");
    } finally {
      closeSync(file);
    }
    if (!sameFileVersion(written, lstatSync(temporary, { bigint: true })))
      throw new Error("Production receipt file changed before publication");
    signal.throwIfAborted();
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function sourceBoundary(source, signal) {
  return {
    name: "webvowl-captured-compiler-inputs",
    enforce: "pre",
    load: {
      order: "pre",
      handler(id) {
        signal.throwIfAborted();
        source.assertCompilerInput(id);
      },
    },
    generateBundle: {
      order: "pre",
      handler(_options, bundle) {
        signal.throwIfAborted();
        const root = this.environment.config.root;
        for (const entry of Object.values(bundle)) {
          if (entry.type === "chunk") {
            for (const id of entry.moduleIds) source.assertCompilerInput(id);
          } else {
            for (const name of entry.originalFileNames ?? [])
              source.assertCompilerInput(resolve(root, name));
          }
        }
      },
    },
  };
}

async function buildCapturedVite(source, configuration, signal) {
  const plugins = (configuration.plugins ?? []).flat(Infinity);
  const owners = plugins.filter(
    (plugin) => plugin?.name === "webvowl-generated-asset-cleanup",
  );
  if (
    owners.length !== 1 ||
    typeof owners[0].api?.observeCapturedBuild !== "function"
  )
    throw new Error(
      "Captured Vite configuration requires one generated asset owner",
    );
  const completedOutput = owners[0].api.observeCapturedBuild(source, signal);
  const worker = configuration.worker ?? {};
  const assetInlining = configuration.build?.assetsInlineLimit;
  const observeAssets =
    assetInlining === undefined || typeof assetInlining === "function";
  const { build } = await import("vite");
  signal.throwIfAborted();
  await build({
    ...configuration,
    root: resolve(source.directory, configuration.root ?? "."),
    mode: "production",
    configFile: false,
    plugins: [sourceBoundary(source, signal), ...plugins],
    worker: {
      ...worker,
      plugins: () => [
        sourceBoundary(source, signal),
        ...(worker.plugins?.() ?? []),
      ],
    },
    build: {
      ...configuration.build,
      ...(observeAssets
        ? {
            assetsInlineLimit(file, bytes) {
              source.verifyCompilerAsset(file, bytes);
              return assetInlining?.(file, bytes);
            },
          }
        : {}),
      outDir: join(source.repository, "deploy"),
    },
  });
  await publishReceipt(source, completedOutput, signal);
}

function isOrdinaryProduction(args) {
  return (
    (args.length === 0 ||
      (args.length === 1 && args[0] === "--mode=production") ||
      (args.length === 2 &&
        ["--mode", "-m"].includes(args[0]) &&
        args[1] === "production")) &&
    (process.env.NODE_ENV === undefined ||
      process.env.NODE_ENV === "production")
  );
}

async function runOrdinaryVite(args) {
  const cli = join(projectRoot, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(process.execPath, [cli, "build", ...args], {
    cwd: projectRoot,
    stdio: "inherit",
    windowsHide: true,
  });
  const [status] = await once(child, "close");
  return status ?? 1;
}

/** Build only the Vite configuration committed or measured inside the capture. */
export async function buildCapturedProduction(repository, options = {}) {
  if (
    typeof repository !== "string" ||
    options === null ||
    typeof options !== "object" ||
    Object.keys(options).some((name) => name !== "signal")
  )
    throw new TypeError(
      "Captured production build accepts only a repository path and optional signal",
    );
  const cancellation = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, cancellation.signal])
    : cancellation.signal;
  const originalDirectory = process.cwd();
  // Vite config loading uses the process working directory.
  if (buildActive)
    throw new Error(
      "A captured production build is already active in this process",
    );
  buildActive = true;
  const interrupt = () =>
    cancellation.abort(new Error("Production build interrupted"));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let source;
  try {
    source = await captureProductionSource(resolve(repository), undefined, {
      signal,
    });
    if (!source) return false;
    process.chdir(source.directory);
    const { loadConfigFromFile } = await import("vite");
    const configPath = join(source.directory, "vite.config.mjs");
    source.assertCompilerInput(configPath);
    const loaded = await loadConfigFromFile(
      {
        command: "build",
        mode: "production",
        isSsrBuild: false,
        isPreview: false,
      },
      configPath,
      source.directory,
    );
    if (!loaded) throw new Error("Missing captured Vite configuration");
    const inputs = loaded.dependencies.map((dependency) =>
      source.assertCompilerInput(dependency),
    );
    if (
      !inputs.includes(
        join(source.directory, "util", "generatedAssetCleanup.mjs"),
      )
    )
      throw new Error(
        "Vite configuration did not import the captured generated asset owner",
      );
    signal.throwIfAborted();
    await buildCapturedVite(source, loaded.config, signal);
    return true;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    try {
      process.chdir(originalDirectory);
      await source?.cleanup();
    } finally {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
      buildActive = false;
    }
  }
}

async function main(args) {
  if (
    isOrdinaryProduction(args) &&
    (await buildCapturedProduction(projectRoot))
  )
    return 0;
  return runOrdinaryVite(args);
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  main(process.argv.slice(2)).then(
    (status) => {
      process.exitCode = status;
    },
    (error) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
