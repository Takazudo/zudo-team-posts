"""Extract only the three adjudicated files from a known immutable Actions ZIP."""

import hashlib
from pathlib import Path
import stat
import sys
import zipfile

path, expected, target = sys.argv[1:]
target = Path(target)
assert Path(path).stat().st_size <= 8_000_000
assert hashlib.sha256(Path(path).read_bytes()).hexdigest() == expected
names = {
    "manifest.json",
    "takazudo-zudo-team-posts-0.2.0.tgz",
    "create-zudo-team-posts-0.2.0.tgz",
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
