"""Check the WebVOWL mirror wrapper without AWS or credentials."""

import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import mimetypes
import subprocess
import sys
import tempfile
import types
import unittest
import zipfile
import zlib
from pathlib import Path
from unittest.mock import patch

import test_release_zip as release_fixtures
import upload_to_s3

BUCKET = "haddenindustries-com-static-assets"
REGION = "eu-west-1"
PREFIX = "webvowl"
HELPER = (
    upload_to_s3.REPOSITORY.parent / "amazon-aws/scripts/upload_to_s3.py"
).resolve()
ASSESSED_INPUTS = upload_to_s3.HELPER_INPUTS
FIXTURE_AUTHORITY = {
    "scripts/upload_to_s3.py": b"# An offline stand-in owns this subprocess boundary.\n",
    "scripts/_python_runtime.py": b"# The stand-in's assessed runtime.\n",
}
PAYLOAD = {
    "index.html": b"new application entry",
    "assets/workers/lazy.js": b"export const lazy = true;",
}
OBSOLETE = {"webvowl/old.js": b"stale", "webvowl/operator.txt": b"unknown owner"}
ADJACENT = "webvowl-other/sentinel"


def completed(command, data, returncode=0):
    return subprocess.CompletedProcess(
        command, returncode, stdout=json.dumps(data), stderr=""
    )


class OfflineTransport:
    """Expose local object data and acknowledge individual simulated provider operations."""

    def __init__(self, payload=PAYLOAD):
        self.payload = payload
        self.operations = []
        self.objects = {
            f"{PREFIX}/index.html": self.object("index.html", payload["index.html"]),
            **{key: self.object(key, data) for key, data in OBSOLETE.items()},
            ADJACENT: self.object(ADJACENT, b"adjacent bytes"),
        }
        self.stage = None
        self.stage_fault = None
        self.helper_exit = 0
        self.fail_upload = False
        self.partial_delete = False
        self.truncated_report = False
        self.fail_list = False
        self.wrong_get_bytes = False
        self.reported_prefix = PREFIX
        self.invalidation_status = "completed"
        self.native_helper = None
        self.stage_process = None

    @staticmethod
    def object(name, body, content_type=None, disposition=None):
        filename = name.rsplit("/", 1)[-1]
        return {
            "body": body,
            "ContentType": content_type
            or mimetypes.guess_file_type(filename)[0]
            or "binary/octet-stream",
            "ContentDisposition": disposition
            or f"inline; filename=\"{filename}\"; filename*=UTF-8''{filename}",
        }

    @staticmethod
    def arg(command, name):
        return command[command.index(name) + 1]

    def run(self, command, **_options):
        if command[0] == "node":
            if self.stage_process:
                return self.stage_process(*command[1:])
            return self.create_fixture_stage(command)
        if command[0] == "aws":
            self.operations.append(("readback", command[2]))
            try:
                return subprocess.CompletedProcess(
                    command, 0, stdout=self.aws(command), stderr=""
                )
            except subprocess.CalledProcessError as error:
                return subprocess.CompletedProcess(
                    command, error.returncode, stdout="", stderr="offline list error"
                )
        if command[0] == sys.executable and command[2].endswith("upload_to_s3.py"):
            if self.native_helper:
                return self.run_native_helper(command)
            return self.run_standin_helper(command)
        raise AssertionError(f"Unexpected subprocess {command!r}")

    def create_fixture_stage(self, command):
        parent = Path(self.arg(command, "--stage-parent"))
        self.stage = parent / "private"
        self.stage.mkdir()
        entries = []
        for name, body in self.payload.items():
            if self.stage_fault != "empty":
                entries.append(
                    {
                        "name": name,
                        "size": len(body),
                        "sha256": hashlib.sha256(body).hexdigest(),
                    }
                )
            if self.stage_fault == "missing" and name != "index.html":
                continue
            path = self.stage / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        if self.stage_fault == "extra":
            (self.stage / "operator.txt").write_bytes(b"unlisted")
        if self.stage_fault == "changed":
            (self.stage / "index.html").write_bytes(
                b"X" * len(self.payload["index.html"])
            )
        return completed(
            command,
            {
                "directory": str(self.stage),
                "entries": entries,
                "sourceRevision": "synthetic fixture",
                "manifestSha256": "f" * 64,
            },
        )

    def check_helper_command(self, command):
        self.stage = Path(command[3])
        self.operations.append(("helper", command[3]))
        assert self.stage.is_dir()
        assert self.arg(command, "--bucket") == BUCKET
        assert self.arg(command, "--region") == REGION
        assert self.arg(command, "--prefix") == PREFIX
        assert {"--delete", "--invalidate-cloudfront", "--json"} <= set(command)
        assert not {
            "--force-delete-all",
            "--dry-run",
            "--exclude",
            "--files-from",
        } & set(command)
        return {
            path.relative_to(self.stage).as_posix(): path.read_bytes()
            for path in self.stage.rglob("*")
            if path.is_file()
        }

    def run_standin_helper(self, command):
        payload = self.check_helper_command(command)
        assert payload == self.payload
        transfers, deleted = [], []
        error = None
        if self.helper_exit:
            error = {"phase": "s3_sync"}
        else:
            for name, body in payload.items():
                key = f"{PREFIX}/{name}"
                content_type = (
                    "text/javascript; charset=utf-8" if name.endswith(".js") else None
                )
                obj = self.object(name, body, content_type)
                skip = key in self.objects and self.objects[key]["body"] == body
                if not skip:
                    self.objects[key] = obj
                transfers.append(
                    {
                        "key": key,
                        "action": "skipped" if skip else "uploaded",
                        "metadata": {
                            "content_type": {
                                "value": content_type,
                                "source": "explicit"
                                if content_type
                                else "aws_cli_inference",
                            },
                            "content_disposition": obj["ContentDisposition"],
                        },
                    }
                )
            candidates = sorted(self.objects.keys() & OBSOLETE.keys())
            self.operations.append(("delete-request", candidates))
            acknowledged = candidates[:1] if self.partial_delete else candidates
            for key in acknowledged:
                del self.objects[key]
                deleted.append({"key": key, "action": "deleted"})
            if self.partial_delete and len(acknowledged) < len(candidates):
                error = {"phase": "s3_delete"}
        result = completed(
            command,
            {
                "schema_version": 1,
                "status": "error" if error else "success",
                "dry_run": False,
                "destination": {
                    "bucket": BUCKET,
                    "prefix": self.reported_prefix,
                    "uri": f"s3://{BUCKET}/{PREFIX}",
                },
                "result": {
                    "transfers": transfers,
                    "deletions": deleted,
                    "cloudfront": {
                        "requested": True,
                        "status": self.invalidation_status,
                    },
                },
                "error": error,
            },
            self.helper_exit or int(error is not None),
        )
        if self.truncated_report:
            result.stdout = '{"result":'
            result.returncode = 27
        return result

    def run_native_helper(self, command):
        payload = self.check_helper_command(command)
        assert payload == self.payload
        output = io.StringIO()
        code = 0
        with (
            patch.object(self.native_helper, "run_cli_command", self.aws),
            patch.object(sys, "argv", command[2:]),
            contextlib.redirect_stdout(output),
        ):
            try:
                self.native_helper.main()
            except SystemExit as error:
                code = error.code
        return subprocess.CompletedProcess(
            command, code, stdout=output.getvalue(), stderr=""
        )

    def aws(self, command, dry_run=False, suppress_log=False):
        # The only intentional substitution for the pinned supplier is its provider/CRC boundary.
        assert not dry_run
        assert self.arg(command, "--region") == REGION
        operation = tuple(command[1:3])
        if operation == ("sts", "get-caller-identity"):
            self.operations.append(("simulated-caller", None))
            return "{}"
        if operation == ("cloudfront", "list-distributions"):
            return json.dumps(
                [{"Id": "FIXTURE", "Origins": [f"{BUCKET}.example.invalid"]}]
            )
        if operation == ("cloudfront", "create-invalidation"):
            batch = self.arg(command, "--invalidation-batch").removeprefix("file://")
            self.operations.append(
                ("invalidate", json.loads(Path(batch).read_text())["Paths"]["Items"])
            )
            return json.dumps(
                {"Invalidation": {"Id": "FIXTURE", "Status": "Completed"}}
            )
        if operation == ("s3", "cp"):
            if self.fail_upload:
                raise subprocess.CalledProcessError(7, command)
            path, destination = Path(command[3]), command[4]
            key = destination.removeprefix(f"s3://{BUCKET}/")
            assert key.startswith(f"{PREFIX}/")
            assert path.is_relative_to(self.stage)
            mime = (
                self.arg(command, "--content-type")
                if "--content-type" in command
                else None
            )
            self.objects[key] = self.object(
                key,
                path.read_bytes(),
                mime,
                self.arg(command, "--content-disposition"),
            )
            self.operations.append(("upload", key))
            return ""
        assert self.arg(command, "--bucket") == BUCKET
        if operation == ("s3api", "list-objects-v2"):
            if self.fail_list:
                raise subprocess.CalledProcessError(11, command)
            assert self.arg(command, "--prefix") == "webvowl/"
            items = [
                {
                    "Key": key,
                    "Size": len(obj["body"]),
                    "ETag": hashlib.sha256(obj["body"]).hexdigest(),
                    "ChecksumCRC64NVME": base64.b64encode(
                        zlib.crc32(obj["body"]).to_bytes(8, "big")
                    ).decode(),
                }
                for key, obj in sorted(self.objects.items())
                if key.startswith("webvowl/")
            ]
            if "--no-paginate" not in command:
                assert self.arg(command, "--query") == "Contents"
                return json.dumps(items)
            start = (
                int(self.arg(command, "--continuation-token"))
                if "--continuation-token" in command
                else 0
            )
            page = {
                "Contents": items[start : start + 2],
                "IsTruncated": start + 2 < len(items),
            }
            if page["IsTruncated"]:
                page["NextContinuationToken"] = str(start + 2)
            self.operations.append(("provider-page", start))
            return json.dumps(page)
        if operation == ("s3api", "delete-objects"):
            path = self.arg(command, "--delete").removeprefix("file://")
            keys = [
                item["Key"] for item in json.loads(Path(path).read_text())["Objects"]
            ]
            self.operations.append(("delete-request", keys))
            acknowledged = keys[:1] if self.partial_delete else keys
            for key in acknowledged:
                del self.objects[key]
            return json.dumps(
                {
                    "Deleted": [{"Key": key} for key in acknowledged],
                    "Errors": [
                        {"Key": key, "Code": "FixtureError"}
                        for key in keys
                        if key not in acknowledged
                    ],
                }
            )
        if operation == ("s3api", "get-object"):
            assert self.stage.is_dir()
            key = self.arg(command, "--key")
            assert key.startswith("webvowl/")
            obj = self.objects[key]
            body = obj["body"]
            etag = hashlib.sha256(body).hexdigest()
            assert self.arg(command, "--if-match") == etag
            path = Path(command[-1])
            assert not path.is_relative_to(self.stage)
            if self.wrong_get_bytes and key == "webvowl/index.html":
                body = b"X" * len(body)
            path.write_bytes(body)
            return json.dumps(
                {
                    "ETag": etag,
                    "ContentLength": len(body),
                    **{
                        header: value
                        for header, value in obj.items()
                        if header != "body"
                    },
                }
            )
        raise AssertionError(f"Unsupported offline AWS operation {command!r}")


class DeploymentWrapperTests(unittest.TestCase):
    def checkout(self, with_helper=True):
        root = Path(
            self.enterContext(tempfile.TemporaryDirectory(prefix="webvowl-s3-fixture-"))
        )
        checkout = root / "webvowl"
        checkout.mkdir()
        if with_helper:
            self.fixture_helper(checkout)
        return checkout

    def fixture_helper(self, checkout):
        sibling = checkout.parent / "amazon-aws"
        for name, content in FIXTURE_AUTHORITY.items():
            path = sibling / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        self.enterContext(
            patch.object(
                upload_to_s3,
                "HELPER_INPUTS",
                {
                    name: hashlib.sha256(content).hexdigest()
                    for name, content in FIXTURE_AUTHORITY.items()
                },
            )
        )
        return sibling

    def deploy(self, checkout, transport):
        output, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            status = upload_to_s3.deploy(checkout, run=transport.run)
        if transport.stage:
            self.assertFalse(
                transport.stage.exists(),
                "Owned stages must be cleaned when the wrapper exits",
            )
        return status, output.getvalue(), errors.getvalue()

    def test_refuses_empty_incomplete_changed_or_extra_stage_before_remote_calls(self):
        checkout = self.checkout()
        for fault in ["empty", "missing", "extra", "changed"]:
            with self.subTest(fault=fault):
                transport = OfflineTransport()
                transport.stage_fault = fault
                with self.assertRaisesRegex(
                    ValueError, "Release stage|release stage member"
                ):
                    self.deploy(checkout, transport)
                self.assertEqual(transport.operations, [])
                self.assertFalse(transport.stage.exists())
                self.assertEqual(
                    set(transport.objects) & OBSOLETE.keys(), OBSOLETE.keys()
                )

    def test_missing_pinned_helper_refuses_before_subprocess_or_deletion(self):
        checkout = self.checkout(with_helper=False)
        with patch("subprocess.run") as run:
            with self.assertRaisesRegex(FileNotFoundError, "Helper script not found"):
                upload_to_s3.deploy(checkout, run=run)
            run.assert_not_called()

    def test_unrelated_sibling_commit_keeps_reviewed_helper_and_runtime_changes_refuse(
        self,
    ):
        checkout = self.checkout(with_helper=False)
        sibling = self.fixture_helper(checkout)

        def git(*args):
            return subprocess.run(
                [
                    "git",
                    "--no-optional-locks",
                    "-c",
                    "user.name=WebVOWL Fixture",
                    "-c",
                    "user.email=webvowl@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                    "-c",
                    f"core.hooksPath={sibling / 'unused-hooks'}",
                    *args,
                ],
                cwd=sibling,
                check=True,
                capture_output=True,
                encoding="utf-8",
            ).stdout.strip()

        git("init")
        git("add", "scripts")
        git("commit", "-m", "Review fixture helper authority")
        assessed = git("rev-parse", "HEAD")
        helper = upload_to_s3._select_helper(checkout)
        (sibling / "unrelated.txt").write_bytes(b"unrelated documentation\n")
        git("add", "unrelated.txt")
        git("commit", "-m", "Add unrelated documentation")
        self.assertNotEqual(git("rev-parse", "HEAD"), assessed)
        self.assertEqual(upload_to_s3._select_helper(checkout), helper)

        runtime = sibling / "scripts/_python_runtime.py"
        runtime.write_bytes(
            FIXTURE_AUTHORITY["scripts/_python_runtime.py"].replace(b"\n", b"\r\n")
        )
        self.assertEqual(upload_to_s3._select_helper(checkout), helper)
        runtime.write_bytes(b"# changed runtime authority\n")
        with self.assertRaisesRegex(ValueError, "runtime.py differs from assessed"):
            upload_to_s3._select_helper(checkout)

    def test_byte_and_header_verification_are_independent(self):
        checkout = self.checkout()
        for defect in ["bytes", "headers", "charset"]:
            with self.subTest(defect=defect):
                transport = OfflineTransport()
                if defect == "headers":
                    transport.objects["webvowl/index.html"]["ContentType"] = (
                        "application/json"
                    )
                if defect == "charset":
                    transport.objects["webvowl/index.html"]["ContentType"] = (
                        'text/html; charset="utf-16le"'
                    )
                transport.wrong_get_bytes = defect == "bytes"
                expectation = (
                    "object bytes differ"
                    if defect == "bytes"
                    else "serving header drift"
                )
                output = io.StringIO()
                with (
                    contextlib.redirect_stdout(output),
                    contextlib.redirect_stderr(io.StringIO()),
                    self.assertRaisesRegex(ValueError, expectation),
                ):
                    upload_to_s3.deploy(checkout, run=transport.run)
                self.assertNotIn("SUCCESS", output.getvalue())
                self.assertFalse(transport.stage.exists())

    def test_failed_helper_preserves_its_exit_when_reconciliation_is_unavailable(self):
        checkout = self.checkout()
        transport = OfflineTransport()
        transport.helper_exit = 37
        transport.fail_list = True
        status, output, errors = self.deploy(checkout, transport)
        self.assertEqual(status, 37)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("Partial deployment inventory unavailable", errors)
        self.assertEqual(set(transport.objects) & OBSOLETE.keys(), OBSOLETE.keys())

    def test_success_report_alone_cannot_certify_the_selected_target_or_mirror(self):
        checkout = self.checkout()
        for defect, expectation in [
            ("prefix", "selected target"),
            ("invalidation", "invalidation is unresolved"),
            ("inventory", "mirror membership differs"),
        ]:
            with self.subTest(defect=defect):
                transport = OfflineTransport()
                if defect == "prefix":
                    transport.reported_prefix = "webvowl-adjacent"
                elif defect == "invalidation":
                    transport.invalidation_status = "failed"
                else:
                    transport.objects["webvowl/unreported.txt"] = transport.object(
                        "unreported.txt",
                        b"remote changes",
                    )
                with self.assertRaisesRegex(ValueError, expectation):
                    self.deploy(checkout, transport)
                self.assertFalse(transport.stage.exists())

    def test_wrapper_completes_first_mirror_and_retries_a_partial_deletion_offline(
        self,
    ):
        checkout = self.checkout()
        fresh = OfflineTransport()
        status, output, _errors = self.deploy(checkout, fresh)
        self.assertEqual(status, 0)
        self.assertIn("SUCCESS: S3 mirror readback verified 2 files", output)
        desired = {
            "webvowl/index.html": PAYLOAD["index.html"],
            "webvowl/assets/workers/lazy.js": PAYLOAD["assets/workers/lazy.js"],
            ADJACENT: b"adjacent bytes",
        }
        exact_deletion = ["webvowl/old.js", "webvowl/operator.txt"]
        self.assertIn(("delete-request", exact_deletion), fresh.operations)
        self.assertEqual(
            {key: item["body"] for key, item in fresh.objects.items()}, desired
        )
        self.assertIn(("readback", "get-object"), fresh.operations)

        interrupted = OfflineTransport()
        interrupted.partial_delete = True
        status, output, errors = self.deploy(checkout, interrupted)
        self.assertEqual(status, 1)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("remote-only keys 1 ('webvowl/operator.txt')", errors)
        self.assertEqual(
            {key: item["body"] for key, item in interrupted.objects.items()},
            {**desired, "webvowl/operator.txt": b"unknown owner"},
        )
        interrupted.partial_delete = False
        status, output, _errors = self.deploy(checkout, interrupted)
        self.assertEqual(status, 0)
        self.assertIn("SUCCESS: S3 mirror readback verified 2 files", output)
        self.assertEqual(
            [
                keys
                for operation, keys in interrupted.operations
                if operation == "delete-request"
            ],
            [exact_deletion, ["webvowl/operator.txt"]],
        )
        self.assertEqual(
            {key: item["body"] for key, item in interrupted.objects.items()}, desired
        )

    def test_truncated_helper_result_reconciles_partial_effects_and_keeps_exit(self):
        checkout = self.checkout()
        interrupted = OfflineTransport()
        interrupted.partial_delete = True
        interrupted.truncated_report = True
        status, output, errors = self.deploy(checkout, interrupted)
        self.assertEqual(status, 27)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("without a usable deployment outcome", errors)
        self.assertIn("remote-only keys 1 ('webvowl/operator.txt')", errors)
        self.assertIn(("readback", "list-objects-v2"), interrupted.operations)
        self.assertNotIn("webvowl/old.js", interrupted.objects)
        self.assertIn("webvowl/operator.txt", interrupted.objects)

    @unittest.skipUnless(
        HELPER.is_file(),
        "Pinned sibling uploader is required for the native offline integration",
    )
    def test_pinned_helper_mirrors_actual_stage_and_retries_partial_effects(self):
        fixture = release_fixtures.ReleaseZipTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        candidate = fixture.accepted_zip()
        self.fixture_helper(fixture.checkout)
        with zipfile.ZipFile(candidate) as archive:
            payload = {
                info.filename.removeprefix("webvowl/"): archive.read(info)
                for info in archive.infolist()
            }
        self.assertEqual(payload, release_fixtures.PUBLIC_PAYLOAD)
        transport = OfflineTransport(payload=payload)
        transport.native_helper = load_pinned_helper()
        transport.stage_process = fixture.node

        transport.fail_upload = True
        status, output, errors = self.deploy(fixture.checkout, transport)
        self.assertEqual(status, 1)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("missing keys", errors)
        self.assertNotIn("delete-request", [name for name, _ in transport.operations])
        self.assertEqual(set(transport.objects) & OBSOLETE.keys(), OBSOLETE.keys())

        transport.fail_upload = False
        transport.partial_delete = True
        status, output, errors = self.deploy(fixture.checkout, transport)
        self.assertEqual(status, 1)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("acknowledged", errors)
        self.assertIn("'webvowl/operator.txt'", errors)
        self.assertIn(("provider-page", 2), transport.operations)
        self.assertIn(("delete-request", sorted(OBSOLETE)), transport.operations)
        first_delete = next(
            index
            for index, (operation, _) in enumerate(transport.operations)
            if operation == "delete-request"
        )
        self.assertEqual(
            {
                key
                for operation, key in transport.operations[:first_delete]
                if operation == "upload"
            },
            {f"webvowl/{name}" for name in payload if name != "index.html"},
        )
        self.assertEqual(
            set(transport.objects) & OBSOLETE.keys(), {"webvowl/operator.txt"}
        )

        transport.partial_delete = False
        status, output, _errors = self.deploy(fixture.checkout, transport)
        self.assertEqual(status, 0)
        self.assertIn("SUCCESS: S3 mirror readback verified", output)
        self.assertIn(
            ("delete-request", ["webvowl/operator.txt"]), transport.operations
        )
        self.assertEqual(
            {key: obj["body"] for key, obj in transport.objects.items()},
            {
                **{f"webvowl/{name}": data for name, data in payload.items()},
                ADJACENT: b"adjacent bytes",
            },
        )
        self.assertEqual(
            (fixture.deploy / "operator.txt").read_bytes(), b"retained operator file"
        )
        first_deployment = OfflineTransport(payload=payload)
        first_deployment.native_helper = transport.native_helper
        first_deployment.stage_process = fixture.node
        status, output, _errors = self.deploy(fixture.checkout, first_deployment)
        self.assertEqual(status, 0)
        self.assertIn("CloudFront completed for this run", output)
        self.assertIn(("delete-request", sorted(OBSOLETE)), first_deployment.operations)
        self.assertEqual(first_deployment.objects, transport.objects)


def load_pinned_helper():
    """Execute the pinned owner's planner against a fake transport and CRC source."""
    with patch.object(upload_to_s3, "HELPER_INPUTS", ASSESSED_INPUTS):
        try:
            upload_to_s3._select_helper(upload_to_s3.REPOSITORY)
        except (FileNotFoundError, ValueError) as error:
            raise unittest.SkipTest(str(error)) from error
    spec = importlib.util.spec_from_file_location("offline_aws_helper", HELPER)
    module = importlib.util.module_from_spec(spec)
    crc_standin = types.SimpleNamespace(crc64nvme=zlib.crc32)
    awscrt = types.SimpleNamespace(checksums=crc_standin)
    with (
        patch.object(sys, "path", [str(HELPER.parent), *sys.path]),
        patch.object(sys, "dont_write_bytecode", True),
        patch.dict(sys.modules, {"awscrt": awscrt, spec.name: module}),
    ):
        spec.loader.exec_module(module)
    return module


class DeploymentArgumentsTests(unittest.TestCase):
    def test_rejects_a_target_override_before_any_helper_call(self):
        with (
            patch.object(sys, "argv", ["upload_to_s3.py", "--prefix", "webvowl-other"]),
            patch.object(upload_to_s3.subprocess, "run") as run,
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
            self.assertRaises(SystemExit) as caught,
        ):
            upload_to_s3.main()
        self.assertEqual(caught.exception.code, 2)
        run.assert_not_called()
