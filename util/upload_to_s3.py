"""Mirror a verified production build to the WebVOWL S3 prefix and read it back."""

import argparse
import hashlib
import json
import mimetypes
import os
import re
import stat
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path

BUCKET = "haddenindustries-com-static-assets"
REGION = "eu-west-1"
PREFIX = "webvowl"
TARGET_URI = f"s3://{BUCKET}/{PREFIX}"
TARGET = {"bucket": BUCKET, "prefix": PREFIX, "uri": TARGET_URI}
HELPER_REVISION = "68c8ca967ffa07709496e08cf6eefe40e890270f"
# Git checkout line endings may differ. The reviewed Python sources and runtime
# version declaration have the same meaning with CRLF or LF.
# Each pair gives the LF digest and the maximum length with every LF expanded.
HELPER_INPUTS = {
    "scripts/upload_to_s3.py": (
        "b425d745a6ada4c169b896c436c3cfcd2e38cdb6a5dff2034fc730062cd2e3d1",
        131_339,
    ),
    "scripts/_python_runtime.py": (
        "2b10076ec64442d7332e546a3ce0f689347c379e259af46f25a3e6821ed7cef5",
        830,
    ),
    ".python-version": (
        "7ee65e010e44e76368fd206dc1a9b566673af376bfbde1ebd9dc6a8454313f7e",
        10,
    ),
}
REPOSITORY = Path(__file__).resolve().parents[1]
STAGING_SCRIPT = Path(__file__).with_name("releaseStaging.mjs").resolve()
SHA256 = re.compile(r"[a-f0-9]{64}")


@dataclass(frozen=True, slots=True)
class HelperSnapshot:
    """Executable path and raw file digests of the privately held supplier."""

    entry_point: Path
    file_digests: tuple[tuple[str, str], ...]
    interpreter: str


@dataclass(frozen=True, slots=True)
class ReleaseMember:
    """Path, byte count and SHA-256 from the shared release stage."""

    name: str
    size: int
    sha256: str


def _capture(run, command):
    return run(
        command,
        check=False,
        capture_output=True,
        encoding="utf-8",
        stdin=subprocess.DEVNULL,
    )


def _output(run, command, operation):
    result = _capture(run, command)
    if result.returncode:
        diagnostic = (result.stderr or "").strip()[:500]
        raise RuntimeError(
            f"{operation} exited {result.returncode}. {diagnostic}".strip()
        )
    return result.stdout


def _open_helper_input(path, flags):
    # Refuse a final symlink or a blocking special-file open where supported.
    return os.open(
        path, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    )


def _read_helper_input(path, maximum_bytes):
    if not path.is_file() or path.resolve() != path:
        return None
    with open(path, "rb", opener=_open_helper_input) as opened:
        info = os.fstat(opened.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > maximum_bytes:
            return None
        # Bound a file that grows after the descriptor's size check as well.
        return opened.read(maximum_bytes + 1)


def _helper_checkouts(repository):
    """Try the adjacent supplier before consulting the main checkout."""
    sibling = (repository.parent / "amazon-aws").resolve()
    yield sibling
    if not (repository / ".git").exists():
        return
    try:
        common = subprocess.check_output(
            ["git", "-C", str(repository), "rev-parse", "--git-common-dir"],
            encoding="utf-8",
            stderr=subprocess.DEVNULL,
        ).strip()
    except OSError, subprocess.CalledProcessError:
        return
    main_repository = (repository / common).resolve().parent
    fallback = (main_repository.parent / "amazon-aws").resolve()
    if fallback != sibling:
        yield fallback


def _approved_helper_input(content, name):
    digest, maximum_bytes = HELPER_INPUTS[name]
    return (
        content is not None
        and len(content) <= maximum_bytes
        and hashlib.sha256(content.replace(b"\r\n", b"\n")).hexdigest() == digest
    )


def _helper_inputs_at_revision(sibling):
    """Read the assessed revision from local Git objects without moving the checkout."""
    if not (sibling / ".git").exists():
        return {}
    command = ["git", "--no-replace-objects", "--no-lazy-fetch", "-C", str(sibling)]
    toplevel = subprocess.check_output(
        [*command, "rev-parse", "--show-toplevel"],
        encoding="utf-8",
        stderr=subprocess.PIPE,
    ).strip()
    if Path(toplevel).resolve() != sibling:
        raise ValueError(
            f"Git resolved the helper checkout to {toplevel!r} instead of {sibling}"
        )
    return {
        name: subprocess.check_output(
            [*command, "cat-file", "blob", f"{HELPER_REVISION}:{name}"],
            stderr=subprocess.PIPE,
        )
        for name in HELPER_INPUTS
    }


def _verified_helper_inputs(sibling):
    helper = sibling / "scripts/upload_to_s3.py"
    inputs = {}
    for name, (_, maximum_bytes) in HELPER_INPUTS.items():
        content = _read_helper_input(sibling / name, maximum_bytes)
        if not _approved_helper_input(content, name):
            try:
                inputs = _helper_inputs_at_revision(sibling)
            except (OSError, subprocess.CalledProcessError) as error:
                diagnostic = getattr(error, "stderr", None) or str(error)
                if isinstance(diagnostic, bytes):
                    diagnostic = diagnostic.decode("utf-8", errors="replace")
                raise ValueError(
                    f"S3 helper input {name} differs from assessed amazon-aws {HELPER_REVISION}. "
                    f"Reading the pinned Git object failed: {diagnostic.strip()[:500]}"
                ) from error
            if inputs:
                break
            if not helper.is_file():
                raise FileNotFoundError(f"Helper script not found at '{helper}'")
            raise ValueError(
                f"S3 helper input {name} differs from assessed amazon-aws {HELPER_REVISION}"
            )
        inputs[name] = content
    for name, content in inputs.items():
        if not _approved_helper_input(content, name):
            raise ValueError(
                f"S3 helper input {name} differs from assessed amazon-aws {HELPER_REVISION}"
            )
    return inputs


@contextmanager
def _select_helper(repository):
    """Own the verified supplier files for the lifetime of the invocation."""
    failures = []
    for sibling in _helper_checkouts(repository):
        try:
            inputs = _verified_helper_inputs(sibling)
        except (OSError, ValueError) as error:
            failures.append(error)
        else:
            break
    else:
        if len(failures) == 1:
            raise failures[0]
        raise ValueError(
            "No verified S3 helper is available. " + " ".join(map(str, failures))
        )

    with tempfile.TemporaryDirectory(prefix="webvowl-s3-helper-") as owned:
        snapshot = Path(owned)
        file_digests = []
        for name, original in inputs.items():
            captured = snapshot / name
            captured.parent.mkdir(parents=True, exist_ok=True)
            captured.write_bytes(original)
            file_digests.append((name, hashlib.sha256(original).hexdigest()))
        yield HelperSnapshot(
            snapshot / "scripts/upload_to_s3.py",
            tuple(sorted(file_digests)),
            _helper_interpreter(sibling),
        )


def _helper_interpreter(supplier):
    environment = supplier / ".venv"
    for candidate in (environment / "Scripts/python.exe", environment / "bin/python"):
        if candidate.is_file():
            return str(candidate)
    return sys.executable


def _sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _raise_walk_error(error):
    raise error


def _verify_stage(parent, descriptor):
    """Verify the exact directory membership before granting delete authorization."""
    directory = Path(descriptor["directory"])
    if (
        not directory.is_absolute()
        or directory.resolve(strict=True) != directory
        or directory.parent != parent.resolve(strict=True)
        or directory.is_symlink()
        or directory.is_junction()
        or not directory.is_dir()
    ):
        raise ValueError("Release stage is outside its owned temporary directory")
    if not SHA256.fullmatch(descriptor.get("manifestSha256", "")):
        raise ValueError("Release stage has no valid manifest digest")
    compiler_input = descriptor.get("compilerInputSha256")
    if not isinstance(compiler_input, str) or not SHA256.fullmatch(compiler_input):
        raise ValueError("Release stage has no valid compiler input digest")
    expected = {}
    for member in descriptor["entries"]:
        name, size, digest = member["name"], member["size"], member["sha256"]
        if (
            not isinstance(name, str)
            or name in expected
            or type(size) is not int
            or size < 0
            or not isinstance(digest, str)
            or not SHA256.fullmatch(digest)
        ):
            raise ValueError("Invalid release stage inventory")
        expected[name] = ReleaseMember(name, size, digest)
    entry = expected.get("index.html")
    if entry is None or entry.size == 0:
        raise ValueError("Release stage requires a nonempty index.html")

    observed = set()
    for root, directories, files in directory.walk(on_error=_raise_walk_error):
        for name in directories:
            child = root / name
            if child.is_symlink() or child.is_junction():
                raise ValueError(
                    f"Redirected release directory {child.relative_to(directory)}"
                )
        for name in files:
            child = root / name
            relative = child.relative_to(directory).as_posix()
            current = child.lstat()
            member = expected.get(relative)
            if (
                member is None
                or not stat.S_ISREG(current.st_mode)
                or current.st_size != member.size
                or _sha256(child) != member.sha256
            ):
                raise ValueError(
                    f"Unexpected or changed release stage member {relative!r}"
                )
            observed.add(relative)
    missing = expected.keys() - observed
    if missing:
        raise ValueError(f"Missing release stage member {min(missing)!r}")
    return directory, {f"{PREFIX}/{name}": member for name, member in expected.items()}


def _aws_json(run, operation, *args):
    return json.loads(
        _output(
            run,
            [
                "aws",
                "s3api",
                operation,
                "--bucket",
                BUCKET,
                "--region",
                REGION,
                "--output",
                "json",
                "--no-cli-pager",
                "--no-cli-auto-prompt",
                *args,
            ],
            f"S3 {operation}",
        )
    )


def _current_objects(run):
    # AWS CLI's JSON mode applies the query after aggregating all service pages.
    entries = _aws_json(
        run, "list-objects-v2", "--prefix", f"{PREFIX}/", "--query", "Contents"
    )
    if entries is None:
        return {}
    if not isinstance(entries, list):
        raise TypeError("S3 readback did not return a complete object inventory")
    objects = {}
    for obj in entries:
        if not isinstance(obj, dict):
            raise TypeError("S3 readback returned invalid object metadata")
        key, size, etag = obj.get("Key"), obj.get("Size"), obj.get("ETag")
        if (
            not isinstance(key, str)
            or not key.startswith(f"{PREFIX}/")
            or key in objects
            or type(size) is not int
            or size < 0
            or not isinstance(etag, str)
            or not etag
        ):
            raise ValueError(
                "S3 readback returned invalid, duplicate or out-of-prefix metadata"
            )
        objects[key] = obj
    return objects


def _keys_preview(keys):
    if not keys:
        return "none"
    return f"{len(keys)} ({', '.join(repr(key) for key in sorted(keys)[:4])})"


def _reconcile_failed_attempt(run, expected):
    try:
        observed = _current_objects(run)
        print(
            "Partial deployment inventory "
            f"has missing keys {_keys_preview(expected.keys() - observed.keys())} "
            f"and remote-only keys {_keys_preview(observed.keys() - expected.keys())}.",
            file=sys.stderr,
        )
    except (OSError, TypeError, ValueError, RuntimeError) as error:
        print(f"Partial deployment inventory unavailable. {error}", file=sys.stderr)


def _helper_metadata(result, expected, *, dry_run=False):
    metadata = {}
    transfer_actions = {"skipped", "would_upload" if dry_run else "uploaded"}
    for transfer in result["transfers"]:
        key = transfer["key"]
        if (
            key in metadata
            or key not in expected
            or transfer["action"] not in transfer_actions
        ):
            raise ValueError("S3 helper reported an unexpected transfer")
        headers = transfer["metadata"]
        mime = headers["content_type"]
        disposition = headers["content_disposition"]
        if not isinstance(disposition, str) or not disposition.startswith("inline;"):
            raise ValueError("S3 helper reported invalid content disposition")
        if mime["source"] == "explicit" and isinstance(mime["value"], str):
            types = {mime["value"].casefold()}
            explicit = True
        elif mime["source"] == "aws_cli_inference" and mime["value"] is None:
            inferred, _ = mimetypes.guess_file_type(expected[key].name, strict=False)
            types = (
                {inferred.casefold()}
                if inferred
                else {"application/octet-stream", "binary/octet-stream"}
            )
            explicit = False
        else:
            raise ValueError("S3 helper reported an unknown content-type policy")
        metadata[key] = types, explicit, disposition
    if metadata.keys() != expected.keys():
        raise ValueError("S3 helper did not account for every staged upload member")
    return metadata


def _serves_expected_type(value, types, explicit):
    if not isinstance(value, str):
        return False
    normalized = value.casefold()
    if explicit:
        return normalized in types
    media_type, parameters, _ = normalized.partition(";")
    media_type = media_type.strip()
    if media_type not in types:
        return False
    if not parameters or not media_type.startswith("text/"):
        return True
    message = EmailMessage()
    try:
        message["Content-Type"] = normalized
    except ValueError:
        return False
    header = message["Content-Type"]
    return not header.defects and header.params.get("charset", "utf-8") in {
        "utf-8",
        "utf8",
    }


def _verify_readback(run, work, expected, metadata):
    observed = _current_objects(run)
    if observed.keys() != expected.keys():
        raise ValueError(
            f"S3 mirror membership differs. Missing {_keys_preview(expected.keys() - observed.keys())}. "
            f"Remote-only {_keys_preview(observed.keys() - expected.keys())}."
        )

    for key, member in expected.items():
        obj = observed[key]
        if obj["Size"] != member.size:
            raise ValueError(f"S3 object size differs for {key!r}")
        # Keep one response body at a time in an owned directory outside the upload source.
        with tempfile.TemporaryDirectory(prefix="readback-", dir=work) as readback:
            path = Path(readback) / "object"
            headers = _aws_json(
                run, "get-object", "--key", key, "--if-match", obj["ETag"], str(path)
            )
            if (
                not isinstance(headers, dict)
                or headers.get("ETag") != obj["ETag"]
                or headers.get("ContentLength") != member.size
                or path.stat().st_size != member.size
                or _sha256(path) != member.sha256
            ):
                raise ValueError(f"S3 object bytes differ for {key!r}")
        types, explicit, disposition = metadata[key]
        encoding = headers.get("ContentEncoding") or ""
        if (
            not _serves_expected_type(headers.get("ContentType"), types, explicit)
            or headers.get("ContentDisposition") != disposition
            or not isinstance(encoding, str)
            or encoding.casefold() not in {"", "identity"}
            or headers.get("CacheControl")
            or headers.get("WebsiteRedirectLocation")
        ):
            raise ValueError(f"S3 serving header drift for {key!r}")

    if _current_objects(run) != observed:
        raise ValueError("S3 mirror changed during readback")


def _report_changes(result):
    if not result:
        return
    uploaded = {
        item["key"] for item in result["transfers"] if item["action"] == "uploaded"
    }
    deleted = {
        item["key"] for item in result["deletions"] if item["action"] == "deleted"
    }
    print(
        f"S3 helper acknowledged uploads {_keys_preview(uploaded)} "
        f"and deletions {_keys_preview(deleted)}.",
        file=sys.stderr,
    )


def _reports_target(report, *, dry_run):
    return (
        isinstance(report, dict)
        and report.get("schema_version") == 1
        and report.get("dry_run") is dry_run
        and report.get("destination") == TARGET
    )


def deploy(repository, *, force=False, dry_run=False, run=subprocess.run):
    """Keep the verified stage alive through sync, invalidation and S3 readback."""
    repository = Path(repository).resolve()
    with (
        _select_helper(repository) as helper,
        tempfile.TemporaryDirectory(prefix="webvowl-deploy-") as owned,
    ):
        work = Path(owned)
        descriptor = json.loads(
            _output(
                run,
                [
                    "node",
                    str(STAGING_SCRIPT),
                    "--stage-parent",
                    str(work),
                    "--repository",
                    str(repository),
                ],
                "Verified production staging",
            )
        )
        source, expected = _verify_stage(work, descriptor)
        revision = descriptor.get("sourceRevision")
        measured = descriptor.get("sourceInputSha256")
        source_identity = (
            f"measurement {measured} based on {revision}"
            if measured
            else f"commit {revision}"
        )
        supplier_identity = ", ".join(
            f"{name}={digest}" for name, digest in helper.file_digests
        )
        print(
            f"{'Previewing' if dry_run else 'Deploying'} "
            f"{len(expected)} verified production files to {TARGET_URI}/ "
            f"from source {source_identity} with manifest {descriptor['manifestSha256']} "
            f"and compiler input SHA-256 {descriptor['compilerInputSha256']}, "
            f"using assessed supplier revision {HELPER_REVISION} and snapshot SHA-256 [{supplier_identity}].",
            file=sys.stderr,
            flush=True,
        )
        command = [
            helper.interpreter,
            "-B",
            str(helper.entry_point),
            str(source),
            "--bucket",
            BUCKET,
            "--region",
            REGION,
            "--prefix",
            PREFIX,
            "--delete",
            "--invalidate-cloudfront",
            "--json",
        ]
        if force:
            command.extend(["--compare-mode", "force"])
        if dry_run:
            command.append("--dry-run")
        # A safe-path interpreter may omit the script directory. Keep the
        # captured runtime first while retaining operator-installed libraries.
        module_path = str(helper.entry_point.parent)
        if inherited := os.environ.get("PYTHONPATH"):
            module_path += os.pathsep + inherited
        try:
            result = run(
                command,
                check=False,
                stdout=subprocess.PIPE,
                encoding="utf-8",
                stdin=subprocess.DEVNULL,
                env={**os.environ, "PYTHONPATH": module_path},
            )
        except KeyboardInterrupt:
            if not dry_run:
                _reconcile_failed_attempt(run, expected)
            return 130

        if result.returncode:
            authentication_only = False
            try:
                report = json.loads(result.stdout)
                if (
                    not _reports_target(report, dry_run=dry_run)
                    or report.get("status") != "error"
                ):
                    raise ValueError("Unverified helper report")
                authentication_only = (
                    report["error"]["phase"] == "authentication"
                    and report["result"] is None
                )
                if not dry_run:
                    _report_changes(report["result"])
            except ValueError, KeyError, TypeError:
                print(
                    "The S3 helper exited without a usable deployment outcome.",
                    file=sys.stderr,
                )
            if not dry_run and not authentication_only:
                _reconcile_failed_attempt(run, expected)
            return result.returncode

        report = json.loads(result.stdout)
        if (
            not _reports_target(report, dry_run=dry_run)
            or report.get("status") != "success"
        ):
            raise ValueError(
                "S3 helper did not report success for the selected target and mode"
            )
        completed = report["result"]
        if dry_run:
            _helper_metadata(completed, expected, dry_run=True)
            counts = completed["counts"]
            print(
                f"Preview complete. {counts['would_upload']} uploads and "
                f"{counts['would_delete']} deletions proposed."
            )
            return 0
        _report_changes(completed)
        invalidation = completed["cloudfront"]
        if invalidation["requested"] is not True or invalidation["status"] not in {
            "completed",
            "not_required",
        }:
            raise ValueError("Current-run CloudFront invalidation is unresolved")
        metadata = _helper_metadata(completed, expected)
        _verify_readback(run, work, expected, metadata)
        print(
            f"SUCCESS: S3 mirror readback verified {len(expected)} files. CloudFront {invalidation['status']} for this run."
        )
    return 0


def main(argv=None):
    """Deploy only to the configured WebVOWL target."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--force", action="store_true", help="Upload every staged file."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect the production mirror plan without changing S3 or CloudFront.",
    )
    args = parser.parse_args(argv)
    try:
        return deploy(REPOSITORY, force=args.force, dry_run=args.dry_run)
    except (OSError, ValueError, RuntimeError, KeyError, TypeError) as error:
        print(f"Deployment verification failed. {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
