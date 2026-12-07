import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const driver = fileURLToPath(import.meta.url);
const mediaTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ttl", "text/turtle"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".woff2", "font/woff2"],
]);

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function pinnedPath(profile, id) {
  const tool = profile.inputs.find((entry) => entry.id === id);
  if (!tool || !isAbsolute(tool.path))
    throw new Error(`The profile must pin ${id}.`);
  return tool.path;
}

function commandEnvironment(job, node, cache) {
  const env = {
    NODE_ENV: "production",
    PATH: dirname(node),
    TEMP: job.privateRoot,
    TMP: job.privateRoot,
    TMPDIR: job.privateRoot,
    TZ: "UTC",
    LC_ALL: "C",
    NPM_CONFIG_CACHE: cache,
  };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return env;
}

function runNode(node, args, job, env) {
  return execute(node, args, {
    cwd: job.sourceRoot,
    env,
    signal: job.signal,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
}

function capturedSource(root, captured) {
  const files = new Map(captured.map(({ path, sha256 }) => [path, sha256]));
  const sourceDirectories = new Set([root]);
  for (const path of files.keys()) {
    let folder = dirname(join(root, path));
    while (!sourceDirectories.has(folder)) {
      sourceDirectories.add(folder);
      folder = dirname(folder);
    }
  }
  const installed = join(root, "node_modules");
  const relativeName = (path) => relative(root, path).split(sep).join("/");
  function assertCompilerInput(id) {
    const path = id.split(/[?#]/u, 1)[0];
    if (!isAbsolute(path)) return;
    const actual = realpathSync.native(path);
    if (
      files.has(relativeName(actual)) ||
      sourceDirectories.has(actual) ||
      actual.startsWith(installed + sep)
    )
      return actual;
    throw new Error(`Compiler read outside the captured inputs: ${path}`);
  }
  function verifyCopy(path, bytes) {
    if (files.get(relativeName(realpathSync.native(path))) !== hash(bytes)) {
      throw new Error(`Copied asset differs from the signed source: ${path}`);
    }
  }
  return {
    directory: root,
    repository: root,
    assertCompilerInput,
    verifyCopy,
    verifyCompilerAsset(path, bytes) {
      const actual = assertCompilerInput(path);
      if (actual) verifyCopy(actual, bytes);
    },
  };
}

async function compile(requestPath) {
  const { root, files, reportPath } = JSON.parse(
    await readFile(requestPath, "utf8"),
  );
  const signal = new AbortController().signal;
  const source = capturedSource(root, files);
  const require = createRequire(join(root, "package.json"));
  const { build, loadConfigFromFile } = await import(
    pathToFileURL(require.resolve("vite")).href
  );
  const compileModule = await import("./capturedViteBuild.mjs");
  const configPath = source.assertCompilerInput(join(root, "vite.config.mjs"));
  const loaded = await loadConfigFromFile(
    {
      command: "build",
      mode: "production",
      isSsrBuild: false,
      isPreview: false,
    },
    configPath,
    root,
  );
  if (
    !loaded ||
    !loaded.dependencies
      .map(source.assertCompilerInput)
      .includes(join(root, "util", "generatedAssetCleanup.mjs"))
  ) {
    throw new Error(
      "The captured Vite configuration must load the generated asset owner.",
    );
  }
  const completedOutput = await compileModule.buildCapturedVite(
    source,
    loaded.config,
    signal,
    build,
  );
  const { manifestSha256 } = completedOutput();
  const { GENERATED_ASSET_MANIFEST, verifyGeneratedAssetManifest } =
    await import(
      pathToFileURL(join(root, "util", "generatedAssetCleanup.mjs")).href
    );
  const output = join(root, "deploy");
  const manifest = verifyGeneratedAssetManifest(output);
  const expected = new Set([
    ...manifest.files,
    GENERATED_ASSET_MANIFEST,
    ".vite/webvowl-build-attempt",
  ]);
  for (const path of await readdir(output, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (path.isDirectory()) continue;
    const name = relative(output, join(path.parentPath, path.name))
      .split(sep)
      .join("/");
    if (!expected.has(name) || !path.isFile()) {
      throw new Error(`Unexpected compiler output: ${name}`);
    }
  }
  await writeFile(
    reportPath,
    JSON.stringify({
      compilerOutput: output,
      ownershipManifestSha256: manifestSha256,
      hashes: manifest.hashes,
      paths: manifest.files,
    }) + "\n",
    { flag: "wx" },
  );
}

function contentType(path) {
  const type = mediaTypes.get(extname(path).toLowerCase());
  if (!type) throw new Error(`No public media type registered for ${path}`);
  return type;
}

/** Drive the captured WebVOWL Vite build inside the shared producer workspace. */
export function createDriver(request) {
  const profile = request.profile;
  const node = pinnedPath(profile, "node");
  const npm = pinnedPath(profile, "npm-cli");
  const attestor = pinnedPath(profile, "release-attestor");
  if (
    resolve(pinnedPath(profile, "webvowl-vite-compiler")) !==
    fileURLToPath(new URL("capturedViteBuild.mjs", import.meta.url))
  ) {
    throw new Error("The profile must pin the loaded WebVOWL compiler module.");
  }
  return {
    async runRecipe(job) {
      const cache = join(job.privateRoot, "npm-cache");
      const npmUserConfiguration = join(job.privateRoot, "empty-user.npmrc");
      const npmGlobalConfiguration = join(
        job.privateRoot,
        "empty-global.npmrc",
      );
      await writeFile(npmUserConfiguration, "", { flag: "wx" });
      await writeFile(npmGlobalConfiguration, "", { flag: "wx" });
      const env = commandEnvironment(job, node, cache);
      await runNode(
        node,
        [
          npm,
          "ci",
          "--include=dev",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--userconfig",
          npmUserConfiguration,
          "--globalconfig",
          npmGlobalConfiguration,
        ],
        job,
        env,
      );
      const compileRequest = join(job.privateRoot, "compile.json");
      const reportPath = join(job.privateRoot, "webvowl-compiler-output.json");
      await writeFile(
        compileRequest,
        JSON.stringify({
          root: job.sourceRoot,
          files: job.source.files,
          reportPath,
        }),
        { flag: "wx" },
      );
      await runNode(node, [driver, "--compile", compileRequest], job, env);
      const output = JSON.parse(await readFile(reportPath, "utf8"));
      for (const name of output.paths) {
        const from = join(output.compilerOutput, name);
        const to = join(job.publicRoot, name);
        await mkdir(dirname(to), { recursive: true });
        await copyFile(from, to, constants.COPYFILE_EXCL);
      }
      return output.paths.map((path) => ({
        path,
        contentType: contentType(path),
        contentEncoding: null,
        contentDisposition: "inline",
        cacheClass: "revalidate",
        references:
          path === "index.html"
            ? output.paths.filter((name) => name !== "index.html")
            : [],
      }));
    },
    async qualify(job) {
      const report = JSON.parse(
        await readFile(
          join(job.privateRoot, "webvowl-compiler-output.json"),
          "utf8",
        ),
      );
      if (
        job.files.length !== report.paths.length ||
        job.files.some(({ path, sha256 }) => report.hashes[path] !== sha256)
      ) {
        throw new Error(
          "The candidate differs from the verified WebVOWL compiler output.",
        );
      }
      const receiptPath = join(job.privateRoot, "webvowl-site-build.json");
      await writeFile(
        receiptPath,
        JSON.stringify({
          compilerOwnershipManifestSha256: report.ownershipManifestSha256,
          releaseManifestSha256: job.manifestSha256,
          sourceCommit: job.source.commit,
        }) + "\n",
        { flag: "wx" },
      );
      return [
        {
          name: "webvowl-site-build",
          status: "passed",
          releaseManifestSha256: job.manifestSha256,
          receiptPath,
        },
      ];
    },
    async attest(job) {
      const { stdout } = await execute(
        node,
        [
          attestor,
          "--manifest",
          job.manifestPath,
          "--evidence",
          job.evidencePath,
        ],
        {
          encoding: "buffer",
          signal: job.signal,
          windowsHide: true,
          cwd: dirname(attestor),
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      return stdout;
    },
  };
}

if (resolve(process.argv[1] ?? "") === driver) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--compile") {
      throw new Error(
        "Use the static site build tool to start WebVOWL production.",
      );
    }
    await compile(process.argv[3]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
