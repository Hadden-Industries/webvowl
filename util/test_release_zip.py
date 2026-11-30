"""Exercise the release writer, its production-build input and independent ZIP readback."""

import base64
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

from verify_release_zip import verify_zip

REPOSITORY = Path(__file__).resolve().parents[1]
MANIFEST = ".vite/webvowl-generated-assets.json"
RELEASE_RECEIPT = ".vite/webvowl-production-release.json"
OWNERSHIP_MODULE = "util/generatedAssetCleanup.mjs"

# This synthetic production fixture declares every expected byte independently of the manifest.
PUBLIC_PAYLOAD = {
    "index.html": b"<!doctype html><title>Release fixture</title>\n",
    "assets/theme.css": b".fixture { color: green }\n",
    "assets/workers/Lazy.js": b"export const token = 'fixture';\n",
    "benchmark.json": b'{"example":"canonical root fixture"}\n',
    "licenses/notice.txt": b"This release fixture notice is public.\n",
    "static/Review.bin": b"\x00\xff\x00reviewed copy",
}
LOCAL_ONLY = {
    "operator.txt": b"retained operator file",
    "assets/canonicalVowlWorker-foreign.js": b"retained JavaScript",
    "assets/canonicalVowlWorker-foreign.js.map": b"retained source map",
    ".vite/operator.json": b"retained local metadata",
    ".htaccess": b"retained operator file at the historical ignore exception",
    "data/benchmark.json": b"retained legacy copy",
}

FIXTURE_CONFIGURATION = """
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGeneratedAssetCleanupPlugin, fixtureOwnerModule } from "./util/generatedAssetCleanup.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const checkout = process.env.WEBVOWL_FIXTURE_CHECKOUT;
const action = process.env.WEBVOWL_FIXTURE_ACTION;
const cleanup = createGeneratedAssetCleanupPlugin();
if (action === "owner-custody") {
  const live = join(checkout, "util", "generatedAssetCleanup.mjs");
  const original = readFileSync(live);
  const edited = Buffer.concat([original, Buffer.from("\\n// Harmless live fixture edit.\\n")]);
  const close = cleanup.closeBundle;
  writeFileSync(live, edited);
  cleanup.closeBundle = {
    ...close,
    handler(error) {
      try {
        close.handler.call(this, error);
        if (!error) {
          writeFileSync(join(dirname(checkout), "executed-ownership-module.json"), JSON.stringify({
            path: fileURLToPath(fixtureOwnerModule),
            liveHadChanged: readFileSync(live).equals(edited),
          }));
        }
      } finally {
        writeFileSync(live, original);
      }
    },
  };
}
const copyInput = join(checkout, "inputs/static/Review.bin");
const originalCopy = readFileSync(copyInput);
const transientInput = join(checkout, "inputs/static/Local.iml");
const compiledPaths = [
  "index.html", "inputs/main.js", "inputs/FixtureWorker.js",
  "inputs/worker-dependency.js", "inputs/source.css", "inputs/text.raw", "inputs/icon.svg",
  "packages/vowl/index.js", "tooling/vendor/deepmerge/index.js",
];
const originalCompilerInputs = action === "compiler-aba"
  ? compiledPaths.map((name) => [join(checkout, name), readFileSync(join(checkout, name), "utf8")])
  : [];
export default ({ mode }) => ({
  root,
  mode,
  configFile: false,
  publicDir: false,
  logLevel: "silent",
  plugins: [
    {
      name: "fixture-application-output",
      buildStart() {
        for (const name of ["assets/theme.css", "assets/workers/Lazy.js", "benchmark.json", "licenses/notice.txt"]) {
          const source = join(root, "inputs", name);
          if (!existsSync(source)) continue;
          this.emitFile({
            type: "asset",
            fileName: name,
            source: readFileSync(source),
          });
        }
        for (const [input, output] of [["reviewed.css", "Reviewed.css"], ["ignored.iml", "Ignored.iml"]]) {
          const added = join(root, "src", input);
          if (existsSync(added))
            this.emitFile({ type: "asset", fileName: "static/" + output, source: readFileSync(added) });
        }
      },
      writeBundle() {
        if (action === "fail") throw new Error("deliberate production writer failure");
        if (action === "change-source")
          writeFileSync(join(checkout, "inputs/assets/theme.css"), "/* changed by concurrent editor */");
      },
    },
    {
      name: "fixture-live-source-change",
      buildStart: {
        order: "post",
        sequential: true,
        async handler() {
          for (const [path, bytes] of originalCompilerInputs)
            writeFileSync(path, bytes.replaceAll("APPROVED_", "CHANGED_"));
          if (action === "interrupt-compile") {
            if (process.platform === "win32") process.emit("SIGINT");
            else process.kill(process.pid, "SIGTERM");
            await new Promise((resolve) => setImmediate(resolve));
            writeFileSync(join(dirname(checkout), "compiler-hook-settled"), "settled");
          }
        },
      },
      writeBundle: {
        order: "pre",
        sequential: true,
        handler() {
          for (const [path, bytes] of originalCompilerInputs)
            writeFileSync(path, bytes);
        },
      },
    },
    {
      name: "fixture-transient-copy-input",
      writeBundle: {
        order: "pre",
        sequential: true,
        handler() {
          if (action === "copy-aba") writeFileSync(copyInput, "transient replacement");
          if (action === "copy-transient-ignored") writeFileSync(transientInput, "transient ignored");
        },
      },
    },
    {
      name: "fixture-static-copy",
      writeBundle(options) {
        const inputs = join(root, "inputs/static");
        const destination = join(options.dir, "static");
        for (const name of readdirSync(inputs)) {
          const source = join(inputs, name);
          let bytes = readFileSync(source);
          if (action === "copy-aba" && name === "Review.bin")
            writeFileSync(copyInput, originalCopy);
          if (action === "copy-altered-buffer" && name === "Review.bin")
            bytes = Buffer.from("unexpected copy bytes");
          const approved = cleanup.api.recordCopiedAsset("static/" + name, bytes, source);
          mkdirSync(destination, { recursive: true });
          writeFileSync(join(destination, name), approved);
        }
      },
    },
    {
      name: "fixture-restore-live-copy-input",
      writeBundle: {
        order: "post",
        sequential: true,
        handler() {
          if (action === "copy-transient-ignored") unlinkSync(transientInput);
        },
      },
    },
    cleanup,
  ],
  worker: {
    format: "es",
    rolldownOptions: {
      output: {
        entryFileNames: "assets/workers/[name].js",
        chunkFileNames: "assets/workers/[name].js",
      },
    },
  },
  build: {
    outDir: join(checkout, "deploy"),
    emptyOutDir: false,
    write: action !== "no-write",
    modulePreload: false,
    rolldownOptions: { output: { entryFileNames: "js/[name].js" } },
  },
});
"""

FIXTURE_BUILD = """
import { join } from "node:path";
import { build, loadConfigFromFile } from "vite";
import { buildCapturedProduction } from "./util/buildProduction.mjs";

const [checkout, mode, action] = process.argv.slice(1);
process.env.WEBVOWL_FIXTURE_CHECKOUT = checkout;
process.env.WEBVOWL_FIXTURE_ACTION = action;
if (mode !== "production" || ["no-write", "direct"].includes(action) ||
    !(await buildCapturedProduction(checkout))) {
  const loaded = await loadConfigFromFile({ command: "build", mode }, join(checkout, "vite.config.mjs"), checkout);
  await build({ ...loaded.config, configFile: false });
}
"""

ZIP_ENTRY_POINT = """
import { createProjectArchive } from "./util/zip.mjs";
console.log(JSON.stringify(await createProjectArchive(process.argv[1])));
"""

UNRELATED_BUILD_CONFIGURATION = """
import { join } from "node:path";
import { build } from "vite";
import { buildCapturedProduction } from "./util/buildProduction.mjs";
import { createGeneratedAssetCleanupPlugin } from "./util/generatedAssetCleanup.mjs";
import { captureProductionSource } from "./util/releaseBuildSource.mjs";

const [checkout, method] = process.argv.slice(1);
const source = await captureProductionSource(checkout);
const owner = createGeneratedAssetCleanupPlugin(
  method === "owner" ? { productionSource: source } : undefined,
);
const configuration = {
  mode: "production",
  configFile: false,
  root: source.directory,
  logLevel: "silent",
  publicDir: false,
  build: { emptyOutDir: false, outDir: join(checkout, "deploy") },
  plugins: [
    {
      name: "unselected-fixture-transform",
      transformIndexHtml(html) { return html + "<p>Unselected fixture output</p>"; },
    },
    owner,
  ],
};
try {
  if (method === "entry") await buildCapturedProduction(source, configuration);
  else {
    const completed = owner.api.observeCapturedBuild?.(source, new AbortController().signal);
    await build(configuration);
    completed?.();
  }
} finally {
  await source.cleanup();
}
"""


class ReleaseZipTests(unittest.TestCase):
    """Use a disposable Git repository and real Vite hooks for the packaging input."""

    def setUp(self):
        workspace = Path(
            self.enterContext(tempfile.TemporaryDirectory(prefix="webvowl-zip-"))
        )
        self.checkout = workspace / "fixture"
        self.checkout.mkdir()
        self.stage_parent = workspace / "stages"
        self.stage_parent.mkdir()
        self.deploy = self.checkout / "deploy"
        self.env = os.environ.copy()
        self.env.pop("NODE_ENV", None)
        self.env.pop("WEBVOWL_APPROVED_SOURCE_SHA256", None)
        # Use the project's tracked ignore rules without writing fixture configuration.
        self.env.update(
            {
                "GIT_CONFIG_COUNT": "2",
                "GIT_CONFIG_KEY_0": "core.excludesFile",
                "GIT_CONFIG_VALUE_0": str(REPOSITORY / ".gitignore"),
                "GIT_CONFIG_KEY_1": "core.hooksPath",
                "GIT_CONFIG_VALUE_1": str(workspace / "unused-hooks"),
                "TEMP": str(self.stage_parent),
                "TMP": str(self.stage_parent),
                "TMPDIR": str(self.stage_parent),
            }
        )
        self.git("init", "--initial-branch=release-fixture")
        (self.checkout / "vite.config.mjs").write_bytes(
            FIXTURE_CONFIGURATION.encode("utf-8")
        )
        owner = self.checkout / OWNERSHIP_MODULE
        owner.parent.mkdir()
        self.fixture_owner_bytes = (
            REPOSITORY / OWNERSHIP_MODULE
        ).read_bytes() + b"\nexport const fixtureOwnerModule = import.meta.url;\n"
        owner.write_bytes(self.fixture_owner_bytes)
        self.git("add", "vite.config.mjs", OWNERSHIP_MODULE)
        for name, contents in PUBLIC_PAYLOAD.items():
            path = self.checkout / (name if name == "index.html" else f"inputs/{name}")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents)
        self.commit("initial fixture")
        for name, contents in LOCAL_ONLY.items():
            path = self.deploy / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(contents)
        self.assertEqual(
            self.git("status", "--porcelain", "--untracked-files=all"),
            "?? deploy/.htaccess",
        )

    def git(self, *args):
        return subprocess.run(
            ["git", *args],
            cwd=self.checkout,
            env=self.env,
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        ).stdout.strip()

    def commit(self, message):
        self.git("add", "index.html", "inputs")
        self.git(
            "-c",
            "user.name=WebVOWL Test",
            "-c",
            "user.email=webvowl@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-m",
            message,
        )

    def node(self, *args, timeout=45):
        return subprocess.run(
            ["node", *args],
            cwd=REPOSITORY,
            env=self.env,
            check=False,
            capture_output=True,
            encoding="utf-8",
            timeout=timeout,
        )

    def build_result(self, mode="production", action="write", *, timeout=45):
        return self.node(
            "--input-type=module",
            "--eval",
            FIXTURE_BUILD,
            "--",
            str(self.checkout),
            mode,
            action,
            timeout=timeout,
        )

    def build(self, mode="production", action="write"):
        result = self.build_result(mode, action)
        if action == "fail":
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("deliberate production writer failure", result.stderr)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)

    def package(self, script=ZIP_ENTRY_POINT):
        return self.node(
            "--input-type=module", "--eval", script, "--", str(self.checkout)
        )

    def accepted_zip(self):
        self.build()
        result = self.package()
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads(result.stdout)
        path = Path(metadata["outputPath"])
        self.assertEqual(path.parent, self.checkout)
        self.assertEqual(
            path.name,
            f"webvowl-release-fixture-{self.git('rev-parse', '--short', 'HEAD')}.zip",
        )
        self.assertEqual(metadata["archiveName"], path.name)
        self.assertEqual(metadata["byteCount"], path.stat().st_size)
        self.assertEqual(
            metadata["archiveSha256"], hashlib.sha256(path.read_bytes()).hexdigest()
        )
        self.assertEqual(
            metadata["manifestSha256"],
            hashlib.sha256((self.deploy / MANIFEST).read_bytes()).hexdigest(),
        )
        self.assertEqual(metadata["sourceRevision"], self.git("rev-parse", "HEAD"))
        self.assert_archive_payload(path)
        self.assertEqual(list(self.stage_parent.iterdir()), [])
        return path

    def assert_archive_payload(self, path, payload=PUBLIC_PAYLOAD):
        with zipfile.ZipFile(path) as archive:
            members = archive.infolist()
            self.assertCountEqual(
                [member.filename for member in members],
                [f"webvowl/{name}" for name in payload],
            )
            for member in members:
                expected = payload[member.filename.removeprefix("webvowl/")]
                self.assertEqual(member.file_size, len(expected))
                self.assertEqual(
                    hashlib.sha256(archive.read(member)).digest(),
                    hashlib.sha256(expected).digest(),
                )

    def assert_package_refusal(
        self, path, previous_bytes, reason, script=ZIP_ENTRY_POINT
    ):
        result = self.package(script)
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(reason, result.stderr)
        self.assertEqual(path.read_bytes(), previous_bytes)
        self.assertEqual(list(self.checkout.glob("webvowl-*.zip")), [path])
        self.assertEqual(list(self.stage_parent.iterdir()), [])

    def test_zip_and_upload_staging_match_the_complete_fixture_payload(self):
        self.accepted_zip()
        stage_result = self.node(
            "util/releaseStaging.mjs",
            "--stage-parent",
            str(self.stage_parent),
            "--repository",
            str(self.checkout),
        )
        self.assertEqual(stage_result.returncode, 0, stage_result.stderr)
        staged = json.loads(stage_result.stdout)
        stage = Path(staged["directory"])
        self.assertEqual(stage.parent, self.stage_parent)
        self.assertEqual(staged["sourceRevision"], self.git("rev-parse", "HEAD"))
        digest = hashlib.sha256((self.deploy / MANIFEST).read_bytes()).hexdigest()
        self.assertEqual(staged["manifestSha256"], digest)
        self.assertEqual(
            staged["compilerInputSha256"],
            json.loads((self.deploy / RELEASE_RECEIPT).read_bytes())[
                "compilerInputSha256"
            ],
        )
        self.assertCountEqual(
            staged["entries"],
            [
                {
                    "name": name,
                    "size": len(contents),
                    "sha256": hashlib.sha256(contents).hexdigest(),
                }
                for name, contents in PUBLIC_PAYLOAD.items()
            ],
        )
        files = {
            path.relative_to(stage).as_posix(): path.read_bytes()
            for path in stage.rglob("*")
            if path.is_file()
        }
        self.assertEqual(files, PUBLIC_PAYLOAD)
        for name, contents in LOCAL_ONLY.items():
            self.assertEqual((self.deploy / name).read_bytes(), contents)

    def test_dev_candidate_and_failed_writes_invalidate_production_admission(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        for mode, action in [
            ("development", "write"),
            ("canonical", "write"),
            ("production", "fail"),
        ]:
            with self.subTest(mode=mode, action=action):
                self.build()
                manifest = (self.deploy / MANIFEST).read_bytes()
                self.build(mode, action)
                if action == "fail":
                    self.assertEqual((self.deploy / MANIFEST).read_bytes(), manifest)
                self.assert_package_refusal(
                    path, previous_bytes, "Verified production build required"
                )

    def test_zip_includes_a_real_vite_worker_and_its_lazy_dependency(self):
        html = (
            b"<!doctype html><title>Worker fixture</title>"
            b'<script type="module" src="/inputs/main.js"></script>\n'
        )
        (self.checkout / "index.html").write_bytes(html)
        for name, source in {
            "main.js": "globalThis.fixtureWorker = new Worker(new URL('./FixtureWorker.js', import.meta.url), {type:'module'});",
            "FixtureWorker.js": "self.onmessage = async () => self.postMessage((await import('./worker-dependency.js')).message);",
            "worker-dependency.js": "export const message = 'lazy worker fixture bytes';",
        }.items():
            (self.checkout / "inputs" / name).write_text(source, encoding="utf-8")
        self.commit("exercise the actual Vite worker closure")
        self.build()
        built_members = [
            "index.html",
            "js/index.js",
            "assets/workers/FixtureWorker.js",
            "assets/workers/worker-dependency.js",
        ]
        # The worker graph and expected paths come from the fixture source. Use the
        # actual built bytes independently of both the ownership manifest and ZIP.
        payload = PUBLIC_PAYLOAD | {
            name: (self.deploy / name).read_bytes() for name in built_members
        }
        self.assertIn(b"FixtureWorker.js", payload["js/index.js"])
        self.assertIn(
            b"worker-dependency.js", payload["assets/workers/FixtureWorker.js"]
        )
        self.assertIn(
            b"lazy worker fixture bytes", payload["assets/workers/worker-dependency.js"]
        )
        result = self.package()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_archive_payload(
            Path(json.loads(result.stdout)["outputPath"]), payload
        )

    def test_non_writing_build_cannot_certify_an_unproven_directory(self):
        self.build(action="no-write")
        self.assertFalse((self.deploy / MANIFEST).exists())
        result = self.package()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Verified production build required", result.stderr)

    def test_production_compiles_captured_app_worker_and_assets_during_live_source_edits(
        self,
    ):
        inputs = {
            "index.html": (
                "<!doctype html><title>APPROVED_HTML</title>"
                '<link rel="stylesheet" href="/inputs/source.css">'
                '<script type="module" src="/inputs/main.js"></script>'
            ),
            "inputs/main.js": """
import raw from "./text.raw?raw";
import { workspace } from "vowl";
import { vendor } from "deepmerge";
globalThis.fixture = ["APPROVED_APP", raw, workspace, vendor];
globalThis.fixtureWorker = new Worker(new URL("./FixtureWorker.js", import.meta.url), { type: "module" });
""",
            "inputs/FixtureWorker.js": """
self.onmessage = async () => self.postMessage(["APPROVED_WORKER", (await import("./worker-dependency.js")).message]);
""",
            "inputs/worker-dependency.js": """
import { workspace } from "vowl";
import { vendor } from "deepmerge";
export const message = ["APPROVED_LAZY", workspace, vendor];
""",
            "inputs/source.css": 'html { --marker: APPROVED_CSS; background: url("./icon.svg"); }',
            "inputs/text.raw": "APPROVED_RAW",
            "inputs/icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><text>APPROVED_ASSET</text></svg>',
            "packages/vowl/index.js": 'export const workspace = "APPROVED_WORKSPACE";',
            "tooling/vendor/deepmerge/index.js": 'export const vendor = "APPROVED_VENDOR";',
        }
        for path, contents in inputs.items():
            target = self.checkout / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(contents.encode("utf-8"))
        self.prepare_compiler_installation()
        self.commit("select reviewed compiler inputs")
        for measured in [False, True]:
            with self.subTest(measured=measured):
                if measured:
                    inputs["inputs/main.js"] = inputs["inputs/main.js"].replace(
                        '"APPROVED_APP"', '"APPROVED_APP_MEASURED"'
                    )
                    (self.checkout / "inputs/main.js").write_bytes(
                        inputs["inputs/main.js"].encode("utf-8")
                    )
                    self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
                        "sourceInputSha256"
                    ]
                self.build(action="compiler-aba")
                for path, contents in inputs.items():
                    self.assertEqual(
                        (self.checkout / path).read_bytes(), contents.encode("utf-8")
                    )
                result = self.package()
                self.assertEqual(result.returncode, 0, result.stderr)
                published = json.loads(result.stdout)
                self.assertEqual("sourceInputSha256" in published, measured)
                output = Path(published["outputPath"])
                with zipfile.ZipFile(output) as archive:
                    payload = b"\n".join(
                        archive.read(info) for info in archive.infolist()
                    )
                    for member in [
                        "js/index.js",
                        "assets/workers/worker-dependency.js",
                    ]:
                        member_bytes = archive.read(f"webvowl/{member}")
                        self.assertIn(b"APPROVED_WORKSPACE", member_bytes)
                        self.assertIn(b"APPROVED_VENDOR", member_bytes)
                    if measured:
                        self.assertIn(
                            b"APPROVED_APP_MEASURED",
                            archive.read("webvowl/js/index.js"),
                        )
                inline_assets = re.findall(
                    rb"data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)", payload
                )
                self.assertEqual(len(inline_assets), 1)
                payload += base64.b64decode(inline_assets[0], validate=True)
                for marker in [
                    "HTML",
                    "APP",
                    "WORKER",
                    "LAZY",
                    "CSS",
                    "RAW",
                    "ASSET",
                    "WORKSPACE",
                    "VENDOR",
                ]:
                    with self.subTest(input=marker):
                        self.assertIn(f"APPROVED_{marker}".encode("ascii"), payload)
                        self.assertNotIn(f"CHANGED_{marker}".encode("ascii"), payload)

        old_zip = output.read_bytes()
        wrong_link = self.node(
            "--input-type=module",
            "--eval",
            """
import { rmdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[1];
const link = join(root, "node_modules", "vowl");
if (process.platform === "win32") rmdirSync(link);
else (await import("node:fs")).unlinkSync(link);
symlinkSync(join(root, "tooling/vendor/deepmerge"), link, process.platform === "win32" ? "junction" : "dir");
""",
            "--",
            str(self.checkout),
        )
        self.assertEqual(wrong_link.returncode, 0, wrong_link.stderr)
        refused = self.build_result()
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn(
            "Compiler package link differs from the captured lock", refused.stderr
        )
        self.assertEqual(output.read_bytes(), old_zip)
        self.assertEqual(list(self.stage_parent.iterdir()), [])

    def prepare_compiler_installation(self):
        manifest = {
            "name": "fixture",
            "version": "1.0.0",
            "type": "module",
            "workspaces": ["packages/vowl"],
            "dependencies": {"deepmerge": "file:tooling/vendor/deepmerge"},
        }
        packages = {
            "packages/vowl": {
                "name": "vowl",
                "version": "1.0.0",
                "type": "module",
                "exports": "./index.js",
            },
            "tooling/vendor/deepmerge": {
                "name": "vendored-deepmerge",
                "version": "1.0.0",
                "type": "module",
                "exports": "./index.js",
            },
        }
        lock = {
            "lockfileVersion": 3,
            "packages": {
                "": manifest,
                **packages,
                "node_modules/vowl": {"resolved": "packages/vowl", "link": True},
                "node_modules/deepmerge": {
                    "resolved": "tooling/vendor/deepmerge",
                    "link": True,
                },
            },
        }
        for name, data in {
            "package.json": manifest,
            "package-lock.json": lock,
            **{f"{path}/package.json": package for path, package in packages.items()},
        }.items():
            (self.checkout / name).write_text(json.dumps(data), encoding="utf-8")
        self.git("add", "package.json", "package-lock.json", "packages", "tooling")
        linked = self.node(
            "--input-type=module",
            "--eval",
            """
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[1];
mkdirSync(join(root, "node_modules"));
for (const [name, target] of [["vowl", "packages/vowl"], ["deepmerge", "tooling/vendor/deepmerge"]])
  symlinkSync(join(root, target), join(root, "node_modules", name), process.platform === "win32" ? "junction" : "dir");
""",
            "--",
            str(self.checkout),
        )
        self.assertEqual(linked.returncode, 0, linked.stderr)

    def test_direct_production_build_keeps_local_output_without_release_provenance(
        self,
    ):
        archive = self.accepted_zip()
        previous = archive.read_bytes()
        self.build(action="direct")
        self.assertEqual(
            (self.deploy / "index.html").read_bytes(), PUBLIC_PAYLOAD["index.html"]
        )
        self.assert_package_refusal(
            archive, previous, "Verified production build required"
        )

    def test_certifying_build_entry_rejects_a_caller_configuration(self):
        result = self.node(
            "--input-type=module",
            "--eval",
            UNRELATED_BUILD_CONFIGURATION,
            "--",
            str(self.checkout),
            "entry",
        )
        self.assertNotEqual(result.returncode, 0, result.stderr)
        self.assertIn("accepts only a repository path", result.stderr)
        self.assertFalse((self.deploy / RELEASE_RECEIPT).exists())

    def test_ownership_plugin_does_not_certify_an_unrelated_captured_build(self):
        result = self.node(
            "--input-type=module",
            "--eval",
            UNRELATED_BUILD_CONFIGURATION,
            "--",
            str(self.checkout),
            "owner",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(
            b"Unselected fixture output", (self.deploy / "index.html").read_bytes()
        )
        self.assertFalse((self.deploy / RELEASE_RECEIPT).exists())
        self.assertIn("Verified production build required", self.package().stderr)

    def test_certified_build_executes_the_captured_ownership_module(self):
        result = self.node(
            "--input-type=module",
            "--eval",
            """
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { buildCapturedProduction } from "./util/buildProduction.mjs";

const checkout = process.argv[1];
const liveOwner = new URL("./util/generatedAssetCleanup.mjs", import.meta.url).href;
let afterCapture = 0;
const probe = registerHooks({
  load(url, context, nextLoad) {
    if (url === liveOwner && process.cwd().includes("webvowl-compiler-source-"))
      afterCapture++;
    return nextLoad(url, context);
  },
});
process.env.WEBVOWL_FIXTURE_CHECKOUT = checkout;
process.env.WEBVOWL_FIXTURE_ACTION = "owner-custody";
try {
  assert.equal(await buildCapturedProduction(checkout), true);
} finally {
  probe.deregister();
}
assert.equal(afterCapture, 0, "The build loaded the live ownership module after capture");
""",
            "--",
            str(self.checkout),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        observation = json.loads(
            (self.checkout.parent / "executed-ownership-module.json").read_bytes()
        )
        self.assertTrue(observation["liveHadChanged"])
        selected = Path(observation["path"])
        self.assertEqual(selected.name, "generatedAssetCleanup.mjs")
        self.assertEqual(selected.parent.name, "util")
        self.assertEqual(selected.parents[2], self.stage_parent)
        self.assertTrue(selected.parents[1].name.startswith("webvowl-compiler-source-"))
        self.assertEqual(
            (self.checkout / OWNERSHIP_MODULE).read_bytes(), self.fixture_owner_bytes
        )
        self.assertEqual(list(self.stage_parent.iterdir()), [])
        packaged = self.package()
        self.assertEqual(packaged.returncode, 0, packaged.stderr)

    def test_dirty_build_keeps_local_output_and_cannot_certify_it(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        changed = b".fixture { color: black }\n"
        (self.checkout / "inputs/assets/theme.css").write_bytes(changed)
        self.assertIn("inputs/assets/theme.css", self.git("status", "--porcelain"))
        self.build()
        self.assertEqual((self.deploy / "assets/theme.css").read_bytes(), changed)
        self.assert_package_refusal(
            path, previous_bytes, "Verified production build required"
        )

    def test_production_build_refuses_an_unapproved_measurement(self):
        (self.checkout / "inputs/assets/theme.css").write_bytes(b"/* changed source */")
        self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = "1" * 64
        outcome = self.build_result()
        self.assertNotEqual(outcome.returncode, 0)
        self.assertIn("Approved release source digest does not match", outcome.stderr)

    def test_ignored_source_input_cannot_be_misattributed_to_head(self):
        output = self.accepted_zip()
        previous_bytes = output.read_bytes()
        ignored = self.checkout / "src/ignored.iml"
        ignored.parent.mkdir()
        ignored.write_bytes(b"ignored asset input")
        self.assertEqual(self.git("check-ignore", "src/ignored.iml"), "src/ignored.iml")
        self.assertEqual(
            self.git("status", "--porcelain", "--untracked-files=all"),
            "?? deploy/.htaccess",
        )

        self.build()
        self.assertEqual(
            (self.deploy / "static/Ignored.iml").read_bytes(), ignored.read_bytes()
        )
        self.assert_package_refusal(
            output, previous_bytes, "Verified production build required"
        )
        measurement = self.measure_source()
        self.assertIn(
            {
                "path": "src/ignored.iml",
                "sha256": hashlib.sha256(ignored.read_bytes()).hexdigest(),
            },
            measurement["files"],
        )

    def test_unowned_release_control_collision_preserves_exact_bytes(self):
        for name, data in [
            ("webvowl-build-attempt", b"my retained operator record\r\n"),
            ("webvowl-production-release.json", b'{"authority":"operator"}\n'),
        ]:
            with self.subTest(name=name):
                path = self.deploy / ".vite" / name
                path.write_bytes(data)
                result = self.build_result()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(
                    "Refusing to overwrite unrelated build control", result.stderr
                )
                self.assertEqual(path.read_bytes(), data)
                path.unlink()

    def test_copy_cannot_publish_transient_or_changed_then_restored_bytes(self):
        archive = self.accepted_zip()
        prior = archive.read_bytes()
        copied = self.checkout / "inputs/static/Review.bin"
        self.assertEqual(copied.read_bytes(), PUBLIC_PAYLOAD["static/Review.bin"])
        transient = self.checkout / "inputs/static/Local.iml"
        for measured in [False, True]:
            if measured:
                copied.write_bytes(b"\x00approved working copy")
                self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
                    "sourceInputSha256"
                ]
            approved = copied.read_bytes()
            for action in ["copy-aba", "copy-transient-ignored"]:
                with self.subTest(measured=measured, action=action):
                    result = self.build_result(action=action)
                    self.assertEqual(copied.read_bytes(), approved)
                    self.assertFalse(transient.exists())
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(archive.read_bytes(), prior)
                    self.assertFalse((self.deploy / "static/Local.iml").exists())
                    self.assertEqual(self.package().returncode, 0)
                    self.assert_archive_payload(
                        archive, PUBLIC_PAYLOAD | {"static/Review.bin": approved}
                    )
                    prior = archive.read_bytes()
            result = self.build_result(action="copy-altered-buffer")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Copied source differs", result.stderr)
            self.assertEqual(archive.read_bytes(), prior)

    def test_clean_and_measured_build_receipts_use_native_json_presentation(self):
        receipt = self.deploy / RELEASE_RECEIPT
        compiler_files = {
            "vite.config.mjs": FIXTURE_CONFIGURATION.encode("utf-8"),
            OWNERSHIP_MODULE: self.fixture_owner_bytes,
            **{
                name if name == "index.html" else f"inputs/{name}": contents
                for name, contents in PUBLIC_PAYLOAD.items()
            },
        }
        for measured in [False, True]:
            with self.subTest(measured=measured):
                if measured:
                    approved = b"/* approved changed source */\n"
                    (self.checkout / "inputs/assets/theme.css").write_bytes(approved)
                    compiler_files["inputs/assets/theme.css"] = approved
                    self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
                        "sourceInputSha256"
                    ]
                self.build()
                actual = receipt.read_bytes()
                published = json.loads(actual)
                self.assertEqual("sourceInputSha256" in published, measured)
                records = [
                    [name, hashlib.sha256(contents).hexdigest()]
                    for name, contents in sorted(compiler_files.items())
                ]
                preimage = b"webvowl/compiler-inputs/v1\n" + json.dumps(
                    records, ensure_ascii=False, separators=(",", ":")
                ).encode("utf-8")
                expected_digest = hashlib.sha256(preimage).hexdigest()
                self.assertEqual(published["compilerInputSha256"], expected_digest)
                packaged = self.package()
                self.assertEqual(packaged.returncode, 0, packaged.stderr)
                self.assertEqual(
                    json.loads(packaged.stdout)["compilerInputSha256"], expected_digest
                )
                formatted = self.node(
                    "--input-type=module",
                    "--eval",
                    """
import { readFileSync } from "node:fs";
import { formatJsonSource } from "@hadden-industries/json-quality";
const source = readFileSync(process.argv[1], "utf8");
process.stdout.write(await formatJsonSource(source));
""",
                    "--",
                    str(receipt),
                )
                self.assertEqual(formatted.returncode, 0, formatted.stderr)
                self.assertEqual(actual, formatted.stdout.encode("utf-8"))

    def test_older_build_receipts_keep_ownership_and_require_a_new_build(self):
        archive = self.accepted_zip()
        receipt = self.deploy / RELEASE_RECEIPT
        for old_schema in [1, 2, 3, 4]:
            if old_schema == 2:
                self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
                    "sourceInputSha256"
                ]
                self.build()
            current = json.loads(receipt.read_bytes())
            self.assertEqual(current["schemaVersion"], 5)
            previous_archive = archive.read_bytes()
            del current["compilerInputSha256"]
            receipt.write_text(
                json.dumps(current | {"schemaVersion": old_schema}), encoding="utf-8"
            )
            self.assert_package_refusal(
                archive, previous_archive, "Verified production build required"
            )
            self.build()
            self.assertEqual(json.loads(receipt.read_bytes())["schemaVersion"], 5)
            self.assertEqual(self.package().returncode, 0)
            self.assert_archive_payload(archive)

    @unittest.skipUnless(hasattr(os, "mkfifo"), "POSIX FIFO is required")
    def test_measured_source_rejects_fifo_without_waiting_for_a_writer(self):
        path = self.checkout / "src" / "pipe"
        path.parent.mkdir()
        os.mkfifo(path)
        self.assertTrue(stat.S_ISFIFO(path.stat().st_mode))
        result = self.node(
            "util/releaseSource.mjs", "--repository", str(self.checkout), timeout=8
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Non-file release source input", result.stderr)

    def test_owned_file_hash_refuses_nonregular_and_swapped_inputs(self):
        result = self.node(
            "--input-type=module",
            "--eval",
            """
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { hashOwned } from "./util/dependency-graph.mjs";
const root = process.argv[1];
const file = join(root, "inputs", "regular.bin");
const replacement = join(root, "inputs", "replacement.bin");
const directory = join(root, "inputs", "font");
fs.writeFileSync(file, "original");
fs.writeFileSync(replacement, "switched");
fs.mkdirSync(directory);
const open = fs.openSync;
let attempted = false;
let swap = false;
fs.openSync = (path, flags) => {
  if (path === directory) attempted = true;
  if (swap && path === file) fs.renameSync(replacement, file);
  return open(path, flags);
};
syncBuiltinESMExports();
assert.throws(() => hashOwned(root, "inputs/font"), /Non-file input/);
assert.equal(attempted, false);
assert.equal(hashOwned(root, "inputs/regular.bin").length, 64);
swap = true;
assert.throws(() => hashOwned(root, "inputs/regular.bin"), /Input changed during capture/);
assert.equal(fs.readFileSync(file, "utf8"), "switched");
""",
            "--",
            str(self.checkout),
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_interrupted_compiler_capture_keeps_prior_receipt_and_cleans_up(self):
        archive = self.accepted_zip()
        prior_zip = archive.read_bytes()
        receipt = self.deploy / RELEASE_RECEIPT
        prior_receipt = receipt.read_bytes()
        result = self.node(
            "--input-type=module",
            "--eval",
            """
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { buildCapturedProduction } from "./util/buildProduction.mjs";
const createWriteStream = fs.createWriteStream;
let observed = false;
fs.createWriteStream = (path, options) => {
  const stream = createWriteStream(path, options);
  if (!observed && path.includes("webvowl-compiler-source-")) {
    observed = true;
    stream.once("open", () => {
      console.log("capture stream opened");
      if (process.platform === "win32") process.emit("SIGINT");
      else process.kill(process.pid, "SIGTERM");
    });
  }
  return stream;
};
syncBuiltinESMExports();
await buildCapturedProduction(process.argv[1]);
""",
            "--",
            str(self.checkout),
            timeout=15,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("capture stream opened", result.stdout)
        self.assertIn("Production build interrupted", result.stderr)
        self.assertEqual(receipt.read_bytes(), prior_receipt)
        self.assertEqual(archive.read_bytes(), prior_zip)
        self.assertEqual(list(self.stage_parent.iterdir()), [])

    def test_interrupted_compiler_settles_vite_and_preserves_previous_archive(self):
        archive = self.accepted_zip()
        prior_zip = archive.read_bytes()
        prior_receipt = (self.deploy / RELEASE_RECEIPT).read_bytes()
        result = self.build_result(action="interrupt-compile", timeout=15)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Production build interrupted", result.stderr)
        self.assertEqual(
            (self.checkout.parent / "compiler-hook-settled").read_text(
                encoding="utf-8"
            ),
            "settled",
        )
        self.assertEqual((self.deploy / RELEASE_RECEIPT).read_bytes(), prior_receipt)
        self.assert_package_refusal(
            archive, prior_zip, "Verified production build required"
        )

    def measure_source(self):
        result = self.node("util/releaseSource.mjs", "--repository", str(self.checkout))
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_approved_working_bytes_and_additions_and_deletions_reach_the_zip(self):
        output = self.accepted_zip()
        changed = b".fixture { color: rebeccapurple }\n"
        theme = "assets/theme.css"
        removed = "assets/workers/Lazy.js"
        (self.checkout / "inputs" / theme).write_bytes(changed)
        (self.checkout / "inputs" / removed).unlink()
        added = self.checkout / "src/reviewed.css"
        added.parent.mkdir()
        added.write_bytes(b"/* staged reviewed addition */\n")
        self.git("add", "src/reviewed.css")
        real_index = self.checkout / ".git/index"
        index_bytes = real_index.read_bytes()
        commit = self.git("rev-parse", "HEAD")

        measurement = self.measure_source()
        files = {entry["path"]: entry["sha256"] for entry in measurement["files"]}
        self.assertEqual(files[f"inputs/{theme}"], hashlib.sha256(changed).hexdigest())
        self.assertIsNone(files[f"inputs/{removed}"])
        self.assertEqual(
            files["src/reviewed.css"], hashlib.sha256(added.read_bytes()).hexdigest()
        )
        self.assertEqual(measurement["sourceRevision"], commit)
        self.assertFalse(any(name.startswith("deploy/") for name in files))
        digest = measurement["sourceInputSha256"]
        self.assertNotEqual(digest, commit)

        self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = digest
        self.build()
        del self.env["WEBVOWL_APPROVED_SOURCE_SHA256"]
        result = self.package()
        self.assertEqual(result.returncode, 0, result.stderr)
        published = json.loads(result.stdout)
        self.assertEqual(Path(published["outputPath"]), output)
        self.assertEqual(published["sourceRevision"], commit)
        self.assertEqual(published["sourceInputSha256"], digest)
        expected = PUBLIC_PAYLOAD | {
            theme: changed,
            "static/Reviewed.css": added.read_bytes(),
        }
        del expected[removed]
        self.assert_archive_payload(output, expected)
        self.assertEqual(real_index.read_bytes(), index_bytes)
        self.assertEqual(self.git("rev-parse", "HEAD"), commit)
        self.assertEqual(
            (self.deploy / "operator.txt").read_bytes(), LOCAL_ONLY["operator.txt"]
        )

    def test_interrupted_receipt_validation_keeps_the_candidate_in_memory(self):
        archive = self.accepted_zip()
        prior_zip = archive.read_bytes()
        receipt = self.deploy / RELEASE_RECEIPT
        prior_receipt = receipt.read_bytes()
        result = self.node(
            "--input-type=module",
            "--eval",
            """
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import timers from "node:timers/promises";
import { buildCapturedProduction } from "./util/buildProduction.mjs";

const checkout = process.argv[1];
const metadata = join(checkout, "deploy", ".vite");
const cancellation = new AbortController();
const setImmediate = timers.setImmediate;
let filesAtYield;
timers.setImmediate = async (...args) => {
  if (!new Error().stack.includes("at publishReceipt")) return setImmediate(...args);
  filesAtYield = readdirSync(metadata).filter(
    (name) => name.startsWith("webvowl-production-release.json.") && name.endsWith(".tmp"),
  );
  await setImmediate(...args);
  cancellation.abort(new Error("Cancelled at receipt validation"));
};
syncBuiltinESMExports();
process.env.WEBVOWL_FIXTURE_CHECKOUT = checkout;
process.env.WEBVOWL_FIXTURE_ACTION = "write";
try {
  await assert.rejects(
    buildCapturedProduction(checkout, { signal: cancellation.signal }),
    /Cancelled at receipt validation/,
  );
} finally {
  timers.setImmediate = setImmediate;
  syncBuiltinESMExports();
}
assert.deepEqual(filesAtYield, [], "A pending receipt was exposed during validation");
""",
            "--",
            str(self.checkout),
            timeout=15,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(receipt.read_bytes(), prior_receipt)
        self.assertEqual(
            list(receipt.parent.glob("webvowl-production-release.json.*.tmp")), []
        )
        self.assert_package_refusal(
            archive, prior_zip, "Verified production build required"
        )

    def test_measured_source_changes_before_during_and_after_build_refuse_publication(
        self,
    ):
        output = self.accepted_zip()
        initial_archive = output.read_bytes()
        theme = self.checkout / "inputs/assets/theme.css"
        theme.write_bytes(b"/* first measured edit */")
        self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
            "sourceInputSha256"
        ]
        theme.write_bytes(b"/* edit after review */")
        prior_to_build = self.build_result()
        self.assertNotEqual(prior_to_build.returncode, 0)
        self.assertIn(
            "Approved release source digest does not match", prior_to_build.stderr
        )
        self.assert_package_refusal(
            output, initial_archive, "Verified production build required"
        )

        bytes_written_during_build = theme.read_bytes()
        self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
            "sourceInputSha256"
        ]
        during_build = self.build_result(action="change-source")
        self.assertNotEqual(during_build.returncode, 0)
        self.assertIn(
            "Approved release source changed during the production build",
            during_build.stderr,
        )
        self.assert_package_refusal(
            output, initial_archive, "Verified production build required"
        )

        # Recover with the known source bytes that were emitted before the fixture changed them.
        theme.write_bytes(bytes_written_during_build)
        self.env["WEBVOWL_APPROVED_SOURCE_SHA256"] = self.measure_source()[
            "sourceInputSha256"
        ]
        self.build()
        theme.write_bytes(b"/* changed after a successful production build */")
        self.assert_package_refusal(output, initial_archive, "Source or build changed")

    def test_new_source_revision_cannot_label_an_old_production_build(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        (self.checkout / "inputs/assets/theme.css").write_bytes(
            b"/* newly committed */"
        )
        self.commit("advance the source")
        self.assertEqual(self.git("status", "--porcelain", "--untracked-files=no"), "")
        self.assert_package_refusal(path, previous_bytes, "Source or build changed")

    def test_empty_and_partial_manifests_cannot_override_the_build_receipt(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        control = self.deploy / MANIFEST
        manifest = json.loads(control.read_bytes())
        for names in [[], ["index.html"]]:
            with self.subTest(names=names):
                manifest["files"] = names
                manifest["hashes"] = {
                    name: hashlib.sha256(PUBLIC_PAYLOAD[name]).hexdigest()
                    for name in names
                }
                control.write_text(json.dumps(manifest), encoding="utf-8")
                self.assert_package_refusal(
                    path, previous_bytes, "Verified production build required"
                )

    def test_changed_and_missing_assets_fail_before_replacing_previous_zip(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        name = "assets/workers/Lazy.js"
        member = self.deploy / name
        original = PUBLIC_PAYLOAD[name]
        member.write_bytes(b"X" + original[1:])
        self.assert_package_refusal(
            path, previous_bytes, "failed ownership verification"
        )
        member.unlink()
        self.assert_package_refusal(path, previous_bytes, "Missing production asset")

    def test_warnings_and_failed_rename_keep_previous_zip_and_remove_temporary_files(
        self,
    ):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        warning = """
import { ZipArchive } from "archiver";
const append = ZipArchive.prototype.append;
ZipArchive.prototype.append = function(source, metadata) {
  if (metadata.name === "webvowl/assets/theme.css") {
    this.once("entry", () => this.emit("warning", new Error("deliberate mid-write warning")));
  }
  return append.call(this, source, metadata);
};
"""
        self.assert_package_refusal(
            path,
            previous_bytes,
            "deliberate mid-write warning",
            warning + ZIP_ENTRY_POINT,
        )
        replacement_failure = """
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
fs.renameSync = () => { throw new Error("deliberate replacement refusal"); };
syncBuiltinESMExports();
"""
        self.assert_package_refusal(
            path,
            previous_bytes,
            "deliberate replacement refusal",
            replacement_failure + ZIP_ENTRY_POINT,
        )

    def test_writer_with_same_size_but_wrong_bytes_fails_independent_readback(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        wrong_bytes = """
import { ZipArchive } from "archiver";
const append = ZipArchive.prototype.append;
ZipArchive.prototype.append = function(source, metadata) {
  if (metadata.name === "webvowl/assets/theme.css") source = Buffer.alloc(26, 65);
  return append.call(this, source, metadata);
};
"""
        self.assertEqual(len(PUBLIC_PAYLOAD["assets/theme.css"]), 26)
        self.assert_package_refusal(
            path,
            previous_bytes,
            "Wrong ZIP member bytes",
            wrong_bytes + ZIP_ENTRY_POINT,
        )

    def test_interruption_and_source_change_during_zip_preserve_previous_archive(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        interruption = """
import { ZipArchive } from "archiver";
import { createProjectArchive } from "./util/zip.mjs";
const cancellation = new AbortController();
const append = ZipArchive.prototype.append;
ZipArchive.prototype.append = function(source, metadata) {
  this.once("entry", () => cancellation.abort(new Error("deliberate interruption")));
  return append.call(this, source, metadata);
};
await createProjectArchive(process.argv[1], { signal: cancellation.signal });
"""
        self.assert_package_refusal(
            path, previous_bytes, "deliberate interruption", interruption
        )
        changed_output = """
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ZipArchive } from "archiver";
const append = ZipArchive.prototype.append;
ZipArchive.prototype.append = function(source, metadata) {
  if (metadata.name === "webvowl/assets/theme.css") {
    this.once("entry", () => {
      const original = join(process.argv[1], "deploy", "assets", "theme.css");
      writeFileSync(original, Buffer.alloc(26, 65));
    });
  }
  return append.call(this, source, metadata);
};
"""
        self.assert_package_refusal(
            path,
            previous_bytes,
            "changed after staging",
            changed_output + ZIP_ENTRY_POINT,
        )

    def test_two_overlapping_writers_publish_the_same_complete_payload(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        overlap = """
import assert from "node:assert/strict";
import { ZipArchive } from "archiver";
import { createProjectArchive } from "./util/zip.mjs";
const finalize = ZipArchive.prototype.finalize;
const barrier = Promise.withResolvers();
let arrived = 0;
ZipArchive.prototype.finalize = async function() {
  if (++arrived === 2) barrier.resolve();
  await barrier.promise;
  return finalize.call(this);
};
const results = await Promise.all([
  createProjectArchive(process.argv[1]),
  createProjectArchive(process.argv[1]),
]);
assert.equal(arrived, 2);
assert.deepEqual(results[0], results[1]);
"""
        result = self.package(overlap)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assert_archive_payload(path)
        self.assertEqual(path.read_bytes(), previous_bytes)
        self.assertEqual(list(self.checkout.glob("webvowl-*.zip")), [path])
        self.assertEqual(list(self.stage_parent.iterdir()), [])

    def test_cancellation_while_python_has_archive_open_preserves_previous_archive(
        self,
    ):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        running_readback = """
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { createProjectArchive } from "./util/zip.mjs";
const cancellation = new AbortController();
const spawn = childProcess.spawn;
childProcess.spawn = function(executable, args, options) {
  if (!args.some((arg) => arg.endsWith("verify_release_zip.py")))
    return spawn.call(this, executable, args, options);
  const reader = [
    "import sys, threading, zipfile",
    "with zipfile.ZipFile(sys.argv[1]) as archive:",
    "    assert archive.infolist()",
    "    print('archive opened', file=sys.stderr, flush=True)",
    "    threading.Event().wait()",
  ].join("\\n");
  const child = spawn.call(this, executable, ["-I", "-B", "-c", reader, args.at(-1)], options);
  child.stderr.once("data", (chunk) => {
    if (chunk.toString().includes("archive opened"))
      cancellation.abort(new Error("cancelled during readback"));
  });
  return child;
};
syncBuiltinESMExports();
await createProjectArchive(process.argv[1], { signal: cancellation.signal });
"""
        self.assert_package_refusal(
            path, previous_bytes, "cancelled during readback", running_readback
        )

    def test_zip_changed_after_readback_cannot_replace_previous_archive(self):
        path = self.accepted_zip()
        previous_bytes = path.read_bytes()
        after_readback = """
import childProcess from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const spawn = childProcess.spawn;
childProcess.spawn = function(executable, args, options) {
  const child = spawn.call(this, executable, args, options);
  if (args.some((arg) => arg.endsWith("verify_release_zip.py"))) {
    child.once("close", (code) => {
      if (code !== 0) return;
      const candidate = args.at(-1);
      const bytes = readFileSync(candidate);
      bytes[0] ^= 1;
      writeFileSync(candidate, bytes);
    });
  }
  return child;
};
syncBuiltinESMExports();
"""
        self.assert_package_refusal(
            path,
            previous_bytes,
            "ZIP candidate changed before publication",
            after_readback + ZIP_ENTRY_POINT,
        )


class IndependentZipReadbackTests(unittest.TestCase):
    """Use independent stdlib-written controls to exercise archive admission failures."""

    def test_complete_membership_and_regular_bytes_include_only_optional_ancestors(
        self,
    ):
        contents = b"data"
        entries = [
            {
                "name": "index.html",
                "size": 4,
                "sha256": hashlib.sha256(contents).hexdigest(),
            }
        ]
        member = "webvowl/index.html"
        redirected = zipfile.ZipInfo(member)
        redirected.create_system = 3
        redirected.external_attr = stat.S_IFLNK << 16
        with tempfile.TemporaryDirectory(prefix="webvowl-zip-verifier-") as directory:
            path = Path(directory) / "candidate.zip"
            for files, error in [
                ([(member, contents), ("webvowl/", b"")], None),
                ([(member, contents), (member, contents)], "Duplicate"),
                ([(member, contents), ("webvowl/foreign/", b"")], "Unexpected"),
                ([(member, contents), ("webvowl/INDEX.html", contents)], "Unexpected"),
                ([("webvowl/../outside", contents)], "Unexpected"),
                ([(redirected, contents)], "regular file"),
                ([(member, b"short")], "Wrong ZIP member size"),
                ([(member, b"DATA")], "Wrong ZIP member bytes"),
                ([("webvowl/", b"")], "Missing ZIP member"),
            ]:
                with self.subTest(error=error):
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore", UserWarning)
                        with zipfile.ZipFile(path, "w") as archive:
                            for name, data in files:
                                archive.writestr(name, data)
                    if error is None:
                        verify_zip(path, entries)
                    else:
                        with self.assertRaisesRegex(ValueError, error):
                            verify_zip(path, entries)


if __name__ == "__main__":
    unittest.main()
