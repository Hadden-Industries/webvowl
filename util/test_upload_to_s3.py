"""Check the WebVOWL mirror wrapper without AWS or credentials."""

import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import mimetypes
import os
import stat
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
ASSESSED_INPUTS = upload_to_s3.HELPER_INPUTS
ASSESSED_REVISION = "68c8ca967ffa07709496e08cf6eefe40e890270f"
FIXTURE_COMPILER_INPUT = "c" * 64
FIXTURE_AUTHORITY = {
    "scripts/upload_to_s3.py": (
        b"import json\n"
        b"from _python_runtime import CONTEXT\n"
        b"from fixture_operator_dependency import LABEL\n"
        b'print(json.dumps(["reviewed entry", *CONTEXT, LABEL]))\n'
    ),
    "scripts/_python_runtime.py": (
        b"from pathlib import Path\n"
        b'VERSION = Path(__file__).resolve().parents[1] / ".python-version"\n'
        b'CONTEXT = ("reviewed runtime", VERSION.read_text(encoding="utf-8").strip())\n'
    ),
    ".python-version": b">=3.15.2\n",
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


def expected_snapshot_evidence(inputs):
    digests = ", ".join(
        f"{name}={hashlib.sha256(inputs[name]).hexdigest()}" for name in sorted(inputs)
    )
    return f"assessed supplier revision {ASSESSED_REVISION} and snapshot SHA-256 [{digests}]"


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
        self.helper_snapshot = None
        self.stage_fault = None
        self.helper_exit = 0
        self.fail_upload = False
        self.partial_delete = False
        self.truncated_report = False
        self.fail_list = False
        self.wrong_get_bytes = False
        self.reported_prefix = PREFIX
        self.invalidation_status = "completed"
        self.native_helper = False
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
                "compilerInputSha256": FIXTURE_COMPILER_INPUT,
                "manifestSha256": "f" * 64,
            },
        )

    def check_helper_command(self, command):
        self.helper_snapshot = Path(command[2]).parents[1]
        self.stage = Path(command[3])
        self.operations.append(("helper", command[3]))
        assert self.stage.is_dir()
        assert self.arg(command, "--bucket") == BUCKET
        assert self.arg(command, "--region") == REGION
        assert self.arg(command, "--prefix") == PREFIX
        assert {"--delete", "--invalidate-cloudfront", "--json"} <= set(command)
        assert not {
            "--force-delete-all",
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
        dry_run = "--dry-run" in command
        force = (
            "--compare-mode" in command
            and self.arg(command, "--compare-mode") == "force"
        )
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
                skip = (
                    not force
                    and key in self.objects
                    and self.objects[key]["body"] == body
                )
                if not skip and not dry_run:
                    self.objects[key] = obj
                transfers.append(
                    {
                        "key": key,
                        "action": "skipped"
                        if skip
                        else "would_upload"
                        if dry_run
                        else "uploaded",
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
            if dry_run:
                deleted = [{"key": key, "action": "would_delete"} for key in candidates]
            else:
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
                "dry_run": dry_run,
                "destination": {
                    "bucket": BUCKET,
                    "prefix": self.reported_prefix,
                    "uri": f"s3://{BUCKET}/{PREFIX}",
                },
                "result": {
                    "transfers": transfers,
                    "deletions": deleted,
                    "counts": {
                        "would_upload": sum(
                            transfer["action"] == "would_upload"
                            for transfer in transfers
                        ),
                        "would_delete": len(deleted) if dry_run else 0,
                    },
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
            load_captured_helper(Path(command[2])) as helper,
            patch.object(helper, "run_cli_command", self.aws),
            patch.object(sys, "argv", command[2:]),
            contextlib.redirect_stdout(output),
        ):
            try:
                helper.main()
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

    def fixture_helper(self, checkout, inputs=None, approved=None):
        sibling = checkout.parent / "amazon-aws"
        if inputs is None:
            inputs = FIXTURE_AUTHORITY
        for name, content in inputs.items():
            path = sibling / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        if approved is None:
            approved = {}
            for name, content in inputs.items():
                normalized = content.replace(b"\r\n", b"\n")
                approved[name] = (
                    hashlib.sha256(normalized).hexdigest(),
                    len(normalized.replace(b"\n", b"\r\n")),
                )
        self.enterContext(
            patch.object(
                upload_to_s3,
                "HELPER_INPUTS",
                approved,
            )
        )
        return sibling

    def deploy(self, checkout, transport, **options):
        output, errors = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                status = upload_to_s3.deploy(checkout, run=transport.run, **options)
        finally:
            for owned in (transport.stage, transport.helper_snapshot):
                if owned is not None:
                    self.assertFalse(
                        owned.exists(), f"Temporary directory left at {owned}"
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

    def test_refuses_missing_or_malformed_compiler_identity_before_remote_calls(self):
        checkout = self.checkout()
        field = "compilerInputSha256"
        for replacement in (
            {},
            {field: None},
            {field: 42},
            {field: "C" * 64},
            {field: "c" * 63},
            {field: FIXTURE_COMPILER_INPUT + "\n"},
        ):
            with self.subTest(replacement=replacement):
                transport = OfflineTransport()

                def run(
                    command, replacement=replacement, transport=transport, **_options
                ):
                    if command[0] != "node":
                        self.fail("The wrapper attempted a helper or AWS call")
                    staged = transport.create_fixture_stage(command)
                    descriptor = json.loads(staged.stdout)
                    descriptor.pop(field)
                    descriptor.update(replacement)
                    return completed(command, descriptor)

                with (
                    contextlib.redirect_stderr(io.StringIO()),
                    self.assertRaisesRegex(
                        ValueError, "no valid compiler input digest"
                    ),
                ):
                    upload_to_s3.deploy(checkout, run=run)
                self.assertEqual(transport.operations, [])
                self.assertFalse(transport.stage.exists())

    def test_launch_uses_the_same_reviewed_bytes_after_the_sibling_changes(self):
        checkout = self.checkout()
        sibling = checkout.parent / "amazon-aws"
        entry_name = "scripts/upload_to_s3.py"
        runtime_name = "scripts/_python_runtime.py"
        # Preserve the actual selected byte representation, including CRLF.
        reviewed = dict(FIXTURE_AUTHORITY)
        reviewed[runtime_name] = reviewed[runtime_name].replace(b"\n", b"\r\n")
        (sibling / runtime_name).write_bytes(reviewed[runtime_name])
        operator = checkout.parent / "operator-modules"
        operator.mkdir()
        (operator / "fixture_operator_dependency.py").write_bytes(
            b'LABEL = "operator library"\n'
        )
        transport = OfflineTransport()
        captures = []
        evidence = io.StringIO()

        def run(command, **options):
            if command[0] == "node":
                staged = transport.run(command, **options)
                self.assertEqual(
                    {name: (sibling / name).read_bytes() for name in reviewed},
                    reviewed,
                )
                (sibling / entry_name).write_bytes(b"# A subsequent supplier edit\n")
                (sibling / runtime_name).unlink()
                (sibling / ".python-version").unlink()
                return staged
            if command[0] == sys.executable:
                launched = Path(command[2])
                stage = Path(command[3])
                capture = launched.parents[1]
                before_launch = evidence.getvalue()
                self.assertIn(expected_snapshot_evidence(reviewed), before_launch)
                self.assertIn("from source commit synthetic fixture", before_launch)
                self.assertIn(f"with manifest {'f' * 64}", before_launch)
                self.assertIn(
                    f"compiler input SHA-256 {FIXTURE_COMPILER_INPUT}", before_launch
                )
                self.assertNotIn(str(sibling), before_launch)
                self.assertNotIn(str(capture), before_launch)
                self.assertFalse(launched.is_relative_to(sibling))
                self.assertFalse(launched.is_relative_to(stage))
                self.assertEqual(
                    {name: (capture / name).read_bytes() for name in reviewed},
                    reviewed,
                )
                self.assertFalse((sibling / runtime_name).exists())
                captures.append(capture)
                observed = subprocess.run(
                    command,
                    check=True,
                    capture_output=True,
                    encoding="utf-8",
                    env=options.get("env"),
                )
                self.assertEqual(
                    json.loads(observed.stdout),
                    [
                        "reviewed entry",
                        "reviewed runtime",
                        ">=3.15.2",
                        "operator library",
                    ],
                )
            return transport.run(command, **options)

        with (
            patch.object(
                os,
                "environ",
                {**os.environ, "PYTHONSAFEPATH": "1", "PYTHONPATH": str(operator)},
            ),
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(evidence),
        ):
            self.assertEqual(upload_to_s3.deploy(checkout, run=run), 0)
        self.assertEqual(len(captures), 1)
        self.assertFalse(captures[0].exists())
        self.assertFalse(transport.stage.exists())

        with patch("subprocess.run") as next_run:
            with self.assertRaisesRegex(
                ValueError, "upload_to_s3.py differs from assessed"
            ):
                upload_to_s3.deploy(checkout, run=next_run)
            next_run.assert_not_called()

    def test_partial_helper_capture_is_cleaned_before_any_subprocess(self):
        checkout = self.checkout()
        sibling = checkout.parent / "amazon-aws"
        write_bytes = Path.write_bytes
        snapshots = []

        def fail_runtime_copy(path, content):
            if path.name == "_python_runtime.py":
                self.assertFalse(path.is_relative_to(sibling))
                snapshot = path.parents[1]
                self.assertTrue((snapshot / "scripts/upload_to_s3.py").is_file())
                snapshots.append(snapshot)
                raise OSError("Controlled snapshot write failure")
            return write_bytes(path, content)

        with (
            patch.object(Path, "write_bytes", fail_runtime_copy),
            patch("subprocess.run") as run,
        ):
            with self.assertRaisesRegex(OSError, "snapshot write failure"):
                upload_to_s3.deploy(checkout, run=run)
            run.assert_not_called()
        self.assertEqual(len(snapshots), 1)
        self.assertFalse(snapshots[0].exists())

    def test_supplier_capture_checks_the_opened_handle_and_bounds_the_read(self):
        checkout = self.checkout()
        name = "scripts/upload_to_s3.py"
        ceiling = len(FIXTURE_AUTHORITY[name].replace(b"\n", b"\r\n"))
        real_fstat = os.fstat
        fixture_descriptor = -45
        for mode, size, should_read in (
            (stat.S_IFDIR, 1, False),
            (stat.S_IFREG, ceiling + 1, False),
            (stat.S_IFREG, ceiling, True),
        ):
            with self.subTest(mode=mode, size=size):

                def descriptor_stat(descriptor, mode=mode, size=size):
                    if descriptor == fixture_descriptor:
                        return types.SimpleNamespace(st_mode=mode, st_size=size)
                    return real_fstat(descriptor)

                with (
                    patch.object(upload_to_s3, "open", create=True) as opened,
                    patch.object(os, "fstat", descriptor_stat),
                ):
                    handle = opened.return_value.__enter__.return_value
                    handle.fileno.return_value = fixture_descriptor
                    handle.read.return_value = b"x" * (ceiling + 1)
                    with (
                        self.assertRaisesRegex(
                            ValueError, "upload_to_s3.py differs from assessed"
                        ),
                        upload_to_s3._select_helper(checkout),
                    ):
                        self.fail("The refused file was selected")
                    self.assertEqual(opened.call_count, 1)
                    if should_read:
                        handle.read.assert_called_once_with(ceiling + 1)
                    else:
                        handle.read.assert_not_called()

    def test_interrupted_helper_keeps_interrupt_status_and_cleans_both_directories(
        self,
    ):
        checkout = self.checkout()
        transport = OfflineTransport()

        def run(command, **options):
            if command[0] == sys.executable:
                transport.check_helper_command(command)
                raise KeyboardInterrupt
            return transport.run(command, **options)

        with (
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            self.assertEqual(upload_to_s3.deploy(checkout, run=run), 130)
        self.assertIn(("readback", "list-objects-v2"), transport.operations)
        self.assertFalse(transport.helper_snapshot.exists())
        self.assertFalse(transport.stage.exists())

    def test_unrelated_sibling_commit_keeps_reviewed_helper_and_runtime_changes_refuse(
        self,
    ):
        checkout = self.checkout(with_helper=False)
        sibling = self.fixture_helper(checkout)
        git_environment = {
            key: value
            for key, value in os.environ.items()
            if not key.upper().startswith("GIT_")
        }
        git_environment.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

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
                env=git_environment,
                check=True,
                capture_output=True,
                encoding="utf-8",
            ).stdout.strip()

        git("init", "--template=")
        self.assertEqual(
            Path(git("rev-parse", "--show-toplevel")).resolve(), sibling.resolve()
        )
        metadata = sibling / ".git"
        self.assertTrue(metadata.is_dir())
        self.assertEqual(
            (sibling / git("rev-parse", "--git-common-dir")).resolve(),
            metadata.resolve(),
        )
        self.assertFalse((metadata / "objects/info/alternates").exists())
        git("add", "scripts", ".python-version")
        git("commit", "-m", "Review fixture helper authority")
        assessed = git("rev-parse", "HEAD")
        (sibling / "unrelated.txt").write_bytes(b"unrelated documentation\n")
        git("add", "unrelated.txt")
        git("commit", "-m", "Add unrelated documentation")
        self.assertNotEqual(git("rev-parse", "HEAD"), assessed)
        with upload_to_s3._select_helper(checkout) as helper:
            self.assertEqual(
                helper.entry_point.read_bytes(),
                FIXTURE_AUTHORITY["scripts/upload_to_s3.py"],
            )
            self.assertFalse((helper.entry_point.parents[1] / "unrelated.txt").exists())

        runtime = sibling / "scripts/_python_runtime.py"
        crlf = FIXTURE_AUTHORITY["scripts/_python_runtime.py"].replace(b"\n", b"\r\n")
        runtime.write_bytes(crlf)
        with upload_to_s3._select_helper(checkout) as helper:
            self.assertEqual(
                helper.entry_point.with_name(runtime.name).read_bytes(), crlf
            )
        runtime.write_bytes(b"# changed runtime authority\n")
        with (
            self.assertRaisesRegex(ValueError, "runtime.py differs from assessed"),
            upload_to_s3._select_helper(checkout),
        ):
            self.fail("Changed runtime was admitted")

        with (
            patch.object(upload_to_s3, "HELPER_REVISION", assessed),
            upload_to_s3._select_helper(checkout) as helper,
        ):
            self.assertEqual(
                helper.entry_point.with_name(runtime.name).read_bytes(),
                FIXTURE_AUTHORITY["scripts/_python_runtime.py"],
            )
        self.assertEqual(runtime.read_bytes(), b"# changed runtime authority\n")

    def test_force_preview_keeps_the_stage_gate_and_does_not_change_the_mirror(self):
        checkout = self.checkout()
        transport = OfflineTransport()
        before = dict(transport.objects)
        status, output, errors = self.deploy(
            checkout, transport, force=True, dry_run=True
        )
        self.assertEqual(status, 0)
        self.assertIn("2 uploads and 2 deletions proposed", output)
        self.assertIn(f"compiler input SHA-256 {FIXTURE_COMPILER_INPUT}", errors)
        self.assertEqual(transport.objects, before)
        self.assertEqual(
            [operation for operation, _ in transport.operations], ["helper"]
        )

    def test_discovers_the_helper_beside_the_main_checkout_from_a_worktree(self):
        main = self.checkout()
        worktree = main.parent / "worktrees" / "feature"
        worktree.mkdir(parents=True)
        common = main / ".git"
        (worktree / ".git").write_text(
            f"gitdir: {common}/worktrees/feature\n", encoding="utf-8"
        )
        with (
            patch.object(subprocess, "check_output", return_value=f"{common}\n") as git,
            upload_to_s3._select_helper(worktree) as helper,
        ):
            self.assertEqual(
                helper.entry_point.read_bytes(),
                FIXTURE_AUTHORITY["scripts/upload_to_s3.py"],
            )
        self.assertIn("--git-common-dir", git.call_args.args[0])
        adjacent = worktree.parent / "amazon-aws"
        (adjacent / ".git").mkdir(parents=True)
        # A sparse supplier may have only its Git objects at the adjacent path.
        with (
            patch.object(subprocess, "check_output") as git,
            patch.object(
                upload_to_s3,
                "_helper_inputs_at_revision",
                return_value=FIXTURE_AUTHORITY,
            ) as pinned,
            upload_to_s3._select_helper(worktree) as helper,
        ):
            self.assertEqual(
                helper.entry_point.read_bytes(),
                FIXTURE_AUTHORITY["scripts/upload_to_s3.py"],
            )
        git.assert_not_called()
        pinned.assert_called_once_with(adjacent.resolve())
        with (
            patch.object(subprocess, "check_output", return_value=f"{common}\n") as git,
            patch.object(
                upload_to_s3,
                "_helper_inputs_at_revision",
                side_effect=subprocess.CalledProcessError(128, ["git", "cat-file"]),
            ) as pinned,
            upload_to_s3._select_helper(worktree) as helper,
        ):
            self.assertEqual(
                helper.entry_point.read_bytes(),
                FIXTURE_AUTHORITY["scripts/upload_to_s3.py"],
            )
        self.assertIn("--git-common-dir", git.call_args.args[0])
        pinned.assert_called_once_with(adjacent.resolve())

    def test_supplier_snapshot_keeps_its_checkout_interpreter(self):
        checkout = self.checkout()
        sibling = checkout.parent / "amazon-aws"
        executable = (
            sibling
            / ".venv"
            / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
        )
        executable.parent.mkdir(parents=True)
        executable.touch()
        with upload_to_s3._select_helper(checkout) as helper:
            self.assertEqual(helper.interpreter, str(executable.resolve()))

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
        evidence = expected_snapshot_evidence(FIXTURE_AUTHORITY)
        self.assertIn(evidence, errors)
        self.assertIn(f"compiler input SHA-256 {FIXTURE_COMPILER_INPUT}", errors)
        self.assertIn("without a usable deployment outcome", errors)
        self.assertLess(
            errors.index(evidence), errors.index("without a usable deployment outcome")
        )
        self.assertIn("remote-only keys 1 ('webvowl/operator.txt')", errors)
        self.assertIn(("readback", "list-objects-v2"), interrupted.operations)
        self.assertNotIn("webvowl/old.js", interrupted.objects)
        self.assertIn("webvowl/operator.txt", interrupted.objects)

    def test_pinned_helper_mirrors_actual_stage_and_retries_partial_effects(self):
        inputs = capture_installed_helper()
        fixture = release_fixtures.ReleaseZipTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        candidate = fixture.accepted_zip()
        receipt = json.loads(
            (fixture.deploy / release_fixtures.RELEASE_RECEIPT).read_bytes()
        )
        self.assertEqual(receipt["schemaVersion"], 5)
        expected_release_evidence = (
            f"from source commit {receipt['sourceRevision']}",
            f"with manifest {receipt['manifestSha256']}",
            f"compiler input SHA-256 {receipt['compilerInputSha256']}",
        )
        self.fixture_helper(fixture.checkout, inputs, ASSESSED_INPUTS)
        with zipfile.ZipFile(candidate) as archive:
            payload = {
                info.filename.removeprefix("webvowl/"): archive.read(info)
                for info in archive.infolist()
            }
        self.assertEqual(payload, release_fixtures.PUBLIC_PAYLOAD)
        transport = OfflineTransport(payload=payload)
        transport.native_helper = True
        transport.stage_process = fixture.node

        transport.fail_upload = True
        status, output, errors = self.deploy(fixture.checkout, transport)
        self.assertEqual(status, 1)
        self.assertNotIn("SUCCESS", output)
        self.assertIn("missing keys", errors)
        for evidence in expected_release_evidence:
            self.assertIn(evidence, errors)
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
        status, output, errors = self.deploy(fixture.checkout, transport)
        self.assertEqual(status, 0)
        self.assertIn("SUCCESS: S3 mirror readback verified", output)
        for evidence in expected_release_evidence:
            self.assertIn(evidence, errors)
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


def capture_installed_helper():
    with patch.object(upload_to_s3, "HELPER_INPUTS", ASSESSED_INPUTS):
        try:
            with upload_to_s3._select_helper(upload_to_s3.REPOSITORY) as helper:
                return {
                    name: (helper.entry_point.parents[1] / name).read_bytes()
                    for name in ASSESSED_INPUTS
                }
        except (FileNotFoundError, ValueError) as error:
            raise unittest.SkipTest(str(error)) from error


@contextlib.contextmanager
def load_captured_helper(helper):
    """Execute the wrapper's selected helper with offline provider and CRC ports."""
    spec = importlib.util.spec_from_file_location("offline_aws_helper", helper)
    module = importlib.util.module_from_spec(spec)
    crc_standin = types.SimpleNamespace(crc64nvme=zlib.crc32)
    awscrt = types.SimpleNamespace(checksums=crc_standin)
    with (
        patch.object(sys, "path", [str(helper.parent), *sys.path]),
        patch.object(sys, "dont_write_bytecode", True),
        patch.dict(sys.modules, {"awscrt": awscrt, spec.name: module}),
    ):
        sys.modules.pop("_python_runtime", None)
        spec.loader.exec_module(module)
        assert Path(sys.modules["_python_runtime"].__file__) == helper.with_name(
            "_python_runtime.py"
        )
        yield module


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
