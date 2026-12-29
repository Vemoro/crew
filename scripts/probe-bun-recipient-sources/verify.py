"""Independently read back every source file delivered by the receiver script."""

import hashlib
import json
from pathlib import Path
import sys
import tomllib


fixture = Path(__file__).parent
files = Path(sys.argv[1])
catalog = json.loads((fixture / "catalog.json").read_bytes())
lock = (fixture / "Cargo.lock").read_bytes()
assert hashlib.sha256(lock).hexdigest() == catalog["cargo_lock_sha256"]
registry = {
    f"{entry['name']}-{entry['version']}.crate": entry["checksum"]
    for entry in tomllib.loads(lock.decode())["package"]
    if entry.get("source") == "registry+https://github.com/rust-lang/crates.io-index"
}
entries = catalog["files"]
assert len(entries) == 202
assert {item["filename"]: item["sha256"] for item in entries if item["id"].startswith("cargo/")} == registry
assert set(p.name for p in files.iterdir()) == {item["filename"] for item in entries}
bytes_downloaded = 0
for item in entries:
    path = files / item["filename"]
    assert path.is_file() and not path.is_symlink()
    with path.open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == item["sha256"], item["id"]
    size = path.stat().st_size
    if "bytes" in item:
        assert size == item["bytes"], item["id"]
    bytes_downloaded += size
print(json.dumps({
    "crew_revision": catalog["crew_revision"],
    "oci_digest": catalog["oci_digest"],
    "crew_source_sha256": catalog["crew_source_sha256"],
    "bun_binary_sha256": catalog["bun_binary_sha256"],
    "catalog_sha256": hashlib.sha256((fixture / "catalog.json").read_bytes()).hexdigest(),
    "cargo_lock_sha256": catalog["cargo_lock_sha256"],
    "verified_archives": len(entries),
    "verified_cargo_archives": len(registry),
    "downloaded_bytes": bytes_downloaded,
    "distribution": "No source archives uploaded by this probe.",
}, indent=2))
