import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  createGeneratedAssetCleanupPlugin,
  GENERATED_ASSET_CLEANUP_PLUGIN,
} from "./generatedAssetCleanup.mjs";
import {
  captureProductionSource,
  isCapturedProductionSource,
} from "./releaseBuildSource.mjs";

const script = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(script), "..");

function sourceBoundary(source) {
  return {
    name: "webvowl-captured-compiler-inputs",
    enforce: "pre",
    load: {
      order: "pre",
      handler(id) {
        source.assertCompilerInput(id);
      },
    },
    generateBundle: {
      order: "pre",
      handler(_options, bundle) {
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

/** Run the native app and worker pipelines with a captured root and ordinary deploy output. */
export async function buildCapturedProduction(source, configuration) {
  if (!isCapturedProductionSource(source))
    throw new Error(
      "Vite production build requires an active compiler source capture",
    );
  const plugins = (configuration.plugins ?? []).flat(Infinity);
  const configuredOwner = plugins.find(
    (plugin) => plugin?.name === GENERATED_ASSET_CLEANUP_PLUGIN,
  );
  if (typeof configuredOwner?.api?.recordCopiedAsset !== "function")
    throw new Error("Missing production build ownership plugin");
  const owner = createGeneratedAssetCleanupPlugin({ productionSource: source });
  // The captured configuration's copy callbacks retain its original owner object.
  // Rebind their existing recorder to the same owner that receives bundle hooks.
  configuredOwner.api.recordCopiedAsset = owner.api.recordCopiedAsset;
  const worker = configuration.worker ?? {};
  const assetInlining = configuration.build?.assetsInlineLimit;
  const observeAssets =
    assetInlining === undefined || typeof assetInlining === "function";
  const { build } = await import("vite");
  return build({
    ...configuration,
    root: resolve(source.directory, configuration.root ?? "."),
    mode: "production",
    configFile: false,
    plugins: [
      sourceBoundary(source),
      ...plugins.map((plugin) => (plugin === configuredOwner ? owner : plugin)),
    ],
    worker: {
      ...worker,
      plugins: () => [sourceBoundary(source), ...(worker.plugins?.() ?? [])],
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

async function main(args) {
  if (!isOrdinaryProduction(args)) return runOrdinaryVite(args);
  const source = await captureProductionSource(projectRoot);
  if (!source) return runOrdinaryVite(args);
  const originalDirectory = process.cwd();
  try {
    process.chdir(source.directory);
    const { loadConfigFromFile } = await import("vite");
    const loaded = await loadConfigFromFile(
      {
        command: "build",
        mode: "production",
        isSsrBuild: false,
        isPreview: false,
      },
      join(source.directory, "vite.config.mjs"),
      source.directory,
    );
    if (!loaded) throw new Error("Missing captured Vite configuration");
    for (const dependency of loaded.dependencies)
      source.assertCompilerInput(dependency);
    await buildCapturedProduction(source, loaded.config);
    return 0;
  } finally {
    process.chdir(originalDirectory);
    await source.cleanup();
  }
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
