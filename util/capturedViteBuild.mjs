import { join, resolve } from "node:path";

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

export async function buildCapturedVite(source, configuration, signal, build) {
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
  return completedOutput;
}
