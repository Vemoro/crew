#!/usr/bin/env python3
"""Retrieve pinned Bun source archives without overwriting existing copies."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import tempfile
import urllib.parse
import urllib.request


MAX_ARCHIVE_BYTES = 110_000_000
DOWNLOAD_HOSTS = {
    "codeload.github.com", "static.crates.io", "github.com",
    "release-assets.githubusercontent.com", "objects.githubusercontent.com",
}


def check_url(url):
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.netloc not in DOWNLOAD_HOSTS:
        raise ValueError(f"Unrecognized source host: {url}")
    return url


def verified_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def materialize(output, entry):
    name = entry["filename"]
    if re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.+-]+", name) is None:
        raise ValueError(f"Invalid source archive name: {name}")
    expected = entry["sha256"]
    if re.fullmatch(r"[a-f0-9]{64}", expected) is None:
        raise ValueError(f"Invalid SHA-256 for {name}")
    destination = output / name
    if destination.exists() or destination.is_symlink():
        if destination.is_symlink() or not destination.is_file() or verified_hash(destination) != expected:
            raise ValueError(f"Existing file differs from the catalog: {destination}")
        print(f"Verified existing {name}", flush=True)
        return

    size = entry.get("bytes")
    if size is not None and not 0 < size <= MAX_ARCHIVE_BYTES:
        raise ValueError(f"Invalid source archive size for {name}")
    temporary = None
    try:
        with urllib.request.urlopen(check_url(entry["url"]), timeout=45) as response:
            check_url(response.geturl())
            with tempfile.NamedTemporaryFile(dir=output, suffix=".part", delete=False) as stream:
                temporary = Path(stream.name)
                received = 0
                checksum = hashlib.sha256()
                for block in iter(lambda: response.read(1024 * 1024), b""):
                    received += len(block)
                    if received > (size if size is not None else MAX_ARCHIVE_BYTES):
                        raise ValueError(f"Source archive exceeded expected size: {name}")
                    checksum.update(block)
                    stream.write(block)
        if (size is not None and received != size) or checksum.hexdigest() != expected:
            raise ValueError(f"Source archive differs from the catalog: {name}")
        # A hard link adds a name atomically and fails if another process made
        # that destination in the meantime. Both paths are in the same folder.
        destination.hardlink_to(temporary)
        print(f"Downloaded and verified {name} ({received} bytes)", flush=True)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    parser.add_argument("source_ids", nargs="*", help="Catalog identifiers. Omit to fetch all.")
    args = parser.parse_args()
    catalog = json.loads(Path(__file__).with_name("catalog.json").read_bytes())
    entries = catalog["files"]
    by_id = {entry["id"]: entry for entry in entries}
    if len(by_id) != len(entries) or len({entry["filename"] for entry in entries}) != len(entries):
        parser.error("Catalog contains duplicate source identifiers or filenames")
    unknown = set(args.source_ids) - by_id.keys()
    if unknown:
        parser.error(f"Unknown source identifiers: {', '.join(sorted(unknown))}")
    args.output_directory.mkdir(exist_ok=True, parents=True)
    output = args.output_directory.resolve()
    try:
        for entry in entries:
            if not args.source_ids or entry["id"] in args.source_ids:
                materialize(output, entry)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
