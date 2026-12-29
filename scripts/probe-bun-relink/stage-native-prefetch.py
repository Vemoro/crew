#!/usr/bin/env python3
"""Stage verified GitHub source archives in the pinned Bun build's URL cache."""

import argparse
import hashlib
import json
import re
from pathlib import Path


def stage(catalog, sources, cache):
    entries = json.loads(catalog.read_bytes())["files"]
    pending = {}
    for entry in entries:
        if not entry["id"].startswith("native/"):
            continue
        match = re.fullmatch(
            r"https://codeload\.github\.com/([\w.-]+/[\w.-]+)/tar\.gz/([a-f0-9]{40})", entry["url"]
        )
        name = entry["filename"]
        if not match or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.+-]+", name):
            raise ValueError(f"Unsupported native archive: {entry['id']}")
        repo, ref = match.groups()
        url = f"https://github.com/{repo}/archive/{ref}.tar.gz"
        key = hashlib.sha256(url.encode()).hexdigest()[:32]
        source = sources / name
        if source.is_symlink() or source.stat().st_size != entry["bytes"]:
            raise ValueError(f"Unexpected source file: {name}")
        with source.open("rb") as stream:
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        if checksum != entry["sha256"] or key in pending:
            raise ValueError(f"Source checksum or URL cache key mismatch: {name}")
        pending[key] = (source, {"id": entry["id"], "url": url, "cache_key": key, "sha256": checksum})
    if not pending:
        raise ValueError("The catalog contains no native sources")
    cache.mkdir()
    (cache / "by-url").mkdir()
    for key, (source, _) in pending.items():
        (cache / "by-url" / key).hardlink_to(source)
    print(json.dumps([record for _, record in pending.values()], indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("verified_source_directory", type=Path)
    parser.add_argument("new_cache_directory", type=Path)
    args = parser.parse_args()
    stage(args.catalog, args.verified_source_directory, args.new_cache_directory)
