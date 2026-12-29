#!/usr/bin/env python3
"""Compare every archived file and symlink with the pinned Git object and mode."""

import hashlib
import json
import subprocess
import sys
import tarfile
from pathlib import Path, PurePosixPath


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])


def tracked_entries(repo, commit):
    raw = git(repo, "ls-tree", "-r", "-z", commit)
    entries = {}
    for entry in raw.rstrip(b"\0").split(b"\0"):
        metadata, name = entry.split(b"\t", 1)
        mode, kind, oid = metadata.split()
        if kind != b"blob":
            raise ValueError(f"Additional Git entry needs explicit source handling: {name!r} ({kind!r})")
        entries[name.decode("utf-8", "surrogateescape")] = (mode.decode(), oid.decode())
    return entries


def archived_blob(archive, member):
    if member.issym():
        target = member.linkname.encode("utf-8", "surrogateescape")
        blob = hashlib.sha1(f"blob {len(target)}\0".encode() + target).hexdigest()
        return "120000", blob
    if not member.isfile():
        raise ValueError(f"Unsupported archived entry: {member.name}")
    mode = "100755" if member.mode & 0o111 else "100644"
    hasher = hashlib.sha1(f"blob {member.size}\0".encode())
    with archive.extractfile(member) as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(block)
    return mode, hasher.hexdigest()


def verify(repo, commit, path):
    if git(repo, "rev-parse", commit).decode().strip() != commit:
        raise ValueError("Expected the complete Git commit ID")
    tree = git(repo, "rev-parse", f"{commit}^{{tree}}").decode().strip()
    entries = tracked_entries(repo, commit)
    remaining = entries.copy()
    prefix = f"webkit-{commit}/"
    mismatches = []
    symlinks = 0
    file_bytes = 0
    with tarfile.open(path, mode="r|gz", encoding="utf-8", errors="surrogateescape") as archive:
        for member in archive:
            pure_path = PurePosixPath(member.name)
            if pure_path.is_absolute() or ".." in pure_path.parts:
                raise ValueError(f"Unsafe archive path: {member.name!r}")
            if member.isdir():
                continue
            if not member.name.startswith(prefix):
                raise ValueError(f"Incorrect archive prefix: {member.name!r}")
            name = member.name[len(prefix):]
            expected = remaining.pop(name, None)
            if archived_blob(archive, member) != expected:
                mismatches.append(name)
            symlinks += member.issym()
            file_bytes += member.size
        if archive.pax_headers.get("comment") != commit:
            raise ValueError("Archive Git commit header differs")
    if mismatches or remaining:
        raise ValueError(
            f"{len(mismatches)} changed/unexpected and {len(remaining)} missing entries; "
            f"examples: {mismatches[:5]}, {list(remaining)[:5]}"
        )
    with path.open("rb") as stream:
        sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "webkit_revision": commit,
        "webkit_tree": tree,
        "archive": path.name,
        "archive_sha256": sha256,
        "archive_bytes": path.stat().st_size,
        "regular_files": len(entries) - symlinks,
        "symlinks": symlinks,
        "regular_file_bytes": file_bytes,
    }


if __name__ == "__main__":
    print(json.dumps(verify(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])), indent=2))
