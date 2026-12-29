#!/usr/bin/env python3
"""Verify and extract the two supplied sparse source archives for relinking."""

import argparse
import hashlib
import json
import tarfile
from pathlib import Path


def prepare(catalog, sources, output):
    offered = json.loads(catalog.read_bytes())["local_build_sources"]
    if {entry["component"] for entry in offered} != {"bun", "webkit"} or len(offered) != 2:
        raise ValueError("Exactly one Bun and one WebKit archive are required")
    archives = []
    for entry in offered:
        component = entry["component"]
        name = f"{component}-{entry['archive_commit']}.tar.gz"
        if entry["archive"] != name or Path(name).name != name:
            raise ValueError(f"Unexpected archive name for {component}")
        path = sources / name
        if path.is_symlink() or path.stat().st_size != entry["archive_bytes"]:
            raise ValueError(f"Unexpected archive file: {name}")
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != entry["archive_sha256"]:
                raise ValueError(f"Archive checksum differs: {name}")
        archives.append((component, path, name.removesuffix(".tar.gz")))
    output.mkdir()
    for component, path, prefix in archives:
        with tarfile.open(path, "r:gz") as archive:
            for member in archive:
                name = member.name.rstrip("/")
                if name != prefix and not name.startswith(prefix + "/"):
                    raise ValueError(f"Path outside the {component} archive root: {name}")
                if not (member.isdir() or member.isfile() or member.issym()):
                    raise ValueError(f"Unsupported archive member: {name}")
                archive.extract(member, output, filter="data")
        (output / prefix).rename(output / component)
    print(output.resolve())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("archive_directory", type=Path)
    parser.add_argument("new_output_directory", type=Path)
    args = parser.parse_args()
    prepare(args.catalog, args.archive_directory, args.new_output_directory)
