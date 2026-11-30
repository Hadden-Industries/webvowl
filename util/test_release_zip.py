"""Exercise the release writer, its production-build input and independent ZIP readback."""

import hashlib
import json
import os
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

FIXTURE_BUILD = """
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { createGeneratedAssetCleanupPlugin } from "./util/generatedAssetCleanup.mjs";

const [root, mode, action] = process.argv.slice(1);
const cleanup = createGeneratedAssetCleanupPlugin();
await build({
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
          this.emitFile({
            type: "asset",
            fileName: name,
            source: readFileSync(join(root, "inputs", name)),
          });
        }
      },
      writeBundle() {
        if (action === "fail") throw new Error("deliberate production writer failure");
      },
    },
    ...viteStaticCopy({
      targets: [{
        src: "inputs/static/Review.bin",
        dest: "static",
        rename: { stripBase: true },
        transform: {
          encoding: "buffer",
          handler: (bytes) => cleanup.api.recordCopiedAsset("static/Review.bin", bytes),
        },
      }],
      silent: true,
    }),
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
    outDir: join(root, "deploy"),
    emptyOutDir: false,
    write: action !== "no-write",
    modulePreload: false,
    rolldownOptions: { output: { entryFileNames: "js/[name].js" } },
  },
});
"""

ZIP_ENTRY_POINT = """
import { createProjectArchive } from "./util/zip.mjs";
console.log(JSON.stringify(await createProjectArchive(process.argv[1])));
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

    def node(self, *args):
        return subprocess.run(
            ["node", *args],
            cwd=REPOSITORY,
            env=self.env,
            check=False,
            capture_output=True,
            encoding="utf-8",
            timeout=45,
        )

    def build(self, mode="production", action="write"):
        result = self.node(
            "--input-type=module",
            "--eval",
            FIXTURE_BUILD,
            "--",
            str(self.checkout),
            mode,
            action,
        )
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
