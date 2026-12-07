"""Exercise the independent release ZIP readback."""

import hashlib
import stat
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

from verify_release_zip import verify_zip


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
