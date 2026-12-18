"""Extract only the three adjudicated files from a known immutable Actions ZIP."""

import hashlib
import json
from pathlib import Path
import re
import stat
import sys
import zipfile

path, expected, target = sys.argv[1:]
root = Path(__file__).resolve().parents[2] / "packages"
version = json.loads((root / "zudo-team-posts/package.json").read_text())["version"]
assert version == json.loads(
    (root / "create-zudo-team-posts/package.json").read_text()
)["version"]
assert re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version)
target = Path(target)
assert Path(path).stat().st_size <= 8_000_000
assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == expected
names = {
    "manifest.json",
    f"takazudo-zudo-team-posts-{version}.tgz",
    f"create-zudo-team-posts-{version}.tgz",
}
with zipfile.ZipFile(path) as archive:
    entries = archive.infolist()
    assert len(entries) == len(names)
    assert {entry.filename for entry in entries} == names
    for entry in entries:
        assert not entry.is_dir() and not entry.flag_bits & 1
        assert stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
        assert 0 < entry.file_size < 4_000_000
    assert archive.testzip() is None
    target.mkdir(mode=0o700)
    for entry in entries:
        with (target / entry.filename).open("xb") as stream:
            stream.write(archive.read(entry))
