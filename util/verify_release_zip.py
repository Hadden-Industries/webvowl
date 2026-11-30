"""Check a closed release ZIP against the staging inventory without extracting it."""

import hashlib
import json
import os
import stat
import sys
import zipfile
from pathlib import Path, PurePosixPath

DOS_DIRECTORY = 0x10
WINDOWS_REPARSE_POINT = 0x400


def verify_zip(path, entries):
    """Require the complete regular member set and every decompressed byte."""
    expected = {
        f"webvowl/{entry['name']}": (entry["size"], entry["sha256"])
        for entry in entries
    }
    if not expected or len(expected) != len(entries):
        raise ValueError("Expected inventory is empty or has duplicate paths")
    directories = {
        f"{parent}/"
        for name in expected
        for parent in PurePosixPath(name).parents
        if parent != PurePosixPath(".")
    }
    expected_total = sum(size for size, _ in expected.values())
    seen = set()
    total = 0
    with zipfile.ZipFile(path) as archive:
        for member in archive.infolist():
            name = member.orig_filename
            if name != member.filename or name in seen:
                raise ValueError(f"Duplicate or ambiguous ZIP member {name!r}")
            seen.add(name)
            mode = stat.S_IFMT(member.external_attr >> 16)
            if member.external_attr & WINDOWS_REPARSE_POINT:
                raise ValueError(f"Redirected ZIP member {name!r}")
            if name in directories:
                if mode not in (0, stat.S_IFDIR) or member.file_size:
                    raise ValueError(f"Invalid ZIP directory {name!r}")
                with archive.open(member) as stream:
                    if stream.read(1):
                        raise ValueError(f"ZIP directory has data {name!r}")
                continue
            if name not in expected:
                raise ValueError(f"Unexpected ZIP member {name!r}")
            if mode not in (0, stat.S_IFREG) or member.external_attr & DOS_DIRECTORY:
                raise ValueError(f"ZIP member is not a regular file {name!r}")

            size, sha256 = expected[name]
            if member.file_size != size:
                raise ValueError(f"Wrong ZIP member size {name!r}")
            read = 0
            digest = hashlib.sha256()
            with archive.open(member) as stream:
                while chunk := stream.read(64 * 1024):
                    read += len(chunk)
                    total += len(chunk)
                    if read > size or total > expected_total:
                        raise ValueError(f"Excess ZIP member bytes {name!r}")
                    digest.update(chunk)
            if read != size or digest.hexdigest() != sha256:
                raise ValueError(f"Wrong ZIP member bytes {name!r}")

    missing = expected.keys() - seen
    if missing:
        raise ValueError(f"Missing ZIP member {min(missing)!r}")


def _archive_version(stream):
    version = os.fstat(stream.fileno())
    return (
        version.st_dev,
        version.st_ino,
        version.st_size,
        version.st_mtime_ns,
        version.st_ctime_ns,
    )


def main():
    """Verify the archive and emit the SHA-256 of its closed-file representation."""
    try:
        entries = json.load(sys.stdin)
        with Path(sys.argv[1]).open("rb") as archive:
            before = _archive_version(archive)
            verify_zip(archive, entries)
            archive.seek(0)
            digest = hashlib.file_digest(archive, "sha256").hexdigest()
            if before != _archive_version(archive):
                raise ValueError("ZIP candidate changed during independent readback")
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as error:
        print(error, file=sys.stderr)
        return 1
    print(digest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
