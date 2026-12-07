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

function outputObserver(observe, signal) {
  const fileUrls = new Map();
  return {
    name: "webvowl-captured-output-references",
    enforce: "pre",
    renderStart() {
      fileUrls.clear();
    },
    resolveFileUrl: {
      order: "pre",
      handler({ chunkId, fileName }) {
        const targets = fileUrls.get(chunkId) ?? new Set();
        targets.add(fileName);
        fileUrls.set(chunkId, targets);
        return null;
      },
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        signal.throwIfAborted();
        for (const entry of Object.values(bundle)) {
          if (entry.type !== "chunk") continue;
          observe(entry.fileName, entry.moduleIds, [
            ...entry.imports,
            ...entry.dynamicImports,
            ...(entry.viteMetadata?.importedCss ?? []),
            ...(entry.viteMetadata?.importedAssets ?? []),
            ...(fileUrls.get(entry.preliminaryFileName) ?? []),
          ]);
        }
      },
    },
  };
}

export async function buildCapturedVite(
  source,
  configuration,
  signal,
  build,
  observe,
) {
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
    plugins: [
      sourceBoundary(source, signal),
      ...(observe ? [outputObserver(observe, signal)] : []),
      ...plugins,
    ],
    worker: {
      ...worker,
      plugins: () => [
        sourceBoundary(source, signal),
        ...(observe ? [outputObserver(observe, signal)] : []),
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
