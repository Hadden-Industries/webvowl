import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { captureProductionSource } from "./releaseBuildSource.mjs";

const script = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(script), "..");
const admittedOwners = new WeakMap();
let buildActive = false;

/** The ownership plugin can read its own active admission. Only this entry creates one. */
export function productionAdmission(owner) {
  return admittedOwners.get(owner);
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
  const { createGeneratedAssetCleanupPlugin, GENERATED_ASSET_CLEANUP_PLUGIN } =
    await import("./generatedAssetCleanup.mjs");
  const plugins = (configuration.plugins ?? []).flat(Infinity);
  const configuredOwner = plugins.find(
    (plugin) => plugin?.name === GENERATED_ASSET_CLEANUP_PLUGIN,
  );
  if (typeof configuredOwner?.api?.recordCopiedAsset !== "function")
    throw new Error("Missing production build ownership plugin");
  const owner = createGeneratedAssetCleanupPlugin();
  // The captured configuration's copy callbacks retain its original owner object.
  // Rebind their existing recorder to the same owner that receives bundle hooks.
  configuredOwner.api.recordCopiedAsset = owner.api.recordCopiedAsset;
  const worker = configuration.worker ?? {};
  const assetInlining = configuration.build?.assetsInlineLimit;
  const observeAssets =
    assetInlining === undefined || typeof assetInlining === "function";
  const { build } = await import("vite");
  signal.throwIfAborted();
  admittedOwners.set(owner, Object.freeze({ source, signal }));
  try {
    await build({
      ...configuration,
      root: resolve(source.directory, configuration.root ?? "."),
      mode: "production",
      configFile: false,
      plugins: [
        sourceBoundary(source, signal),
        ...plugins.map((plugin) =>
          plugin === configuredOwner ? owner : plugin,
        ),
      ],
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
    await owner.api.publishCapturedRelease();
  } finally {
    admittedOwners.delete(owner);
  }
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
    for (const dependency of loaded.dependencies)
      source.assertCompilerInput(dependency);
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
