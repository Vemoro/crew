#!/usr/bin/env python3
"""Compare every archived file and symlink with the pinned Git object and mode."""

import argparse
import gzip
import hashlib
import json
import subprocess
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
        if member.mode != 0o777 or member.size != 0:
            raise ValueError(f"Unexpected archived symlink mode: {member.name}")
        target = member.linkname.encode("utf-8", "surrogateescape")
        blob = hashlib.sha1(f"blob {len(target)}\0".encode() + target).hexdigest()
        return "120000", blob
    if not member.isfile():
        raise ValueError(f"Unsupported archived entry: {member.name}")
    if member.mode not in (0o644, 0o755):
        raise ValueError(f"Unexpected archived file mode: {member.name}")
    mode = "100755" if member.mode == 0o755 else "100644"
    hasher = hashlib.sha1(f"blob {member.size}\0".encode())
    with archive.extractfile(member) as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(block)
    return mode, hasher.hexdigest()


def verify(repo, path, snapshot):
    commit = snapshot["archive_commit"]
    if git(repo, "rev-parse", commit).decode().strip() != commit:
        raise ValueError("Expected the complete Git commit ID")
    tree = git(repo, "rev-parse", f"{commit}^{{tree}}").decode().strip()
    parent = git(repo, "rev-parse", f"{commit}^").decode().strip()
    parent_tree = git(repo, "rev-parse", f"{parent}^{{tree}}").decode().strip()
    if tree != snapshot["archive_tree"] or parent != snapshot["upstream_commit"] or parent_tree != snapshot["upstream_tree"]:
        raise ValueError("Archive tree or upstream provenance differs from the snapshot record")
    entries = tracked_entries(repo, commit)
    if len(entries) != snapshot["selected_paths"]:
        raise ValueError("Archive Git tree size differs from the snapshot record")
    remaining = entries.copy()
    prefix = f"{snapshot['component']}-{commit}/"
    mismatches = []
    symlinks = 0
    file_bytes = 0
    directories = {""}
    for tracked_path in entries:
        directories.update(str(parent) for parent in PurePosixPath(tracked_path).parents if str(parent) != ".")
    seen = set()
    with gzip.open(path, "rb") as stream:
        with tarfile.open(fileobj=stream, mode="r|", encoding="utf-8", errors="surrogateescape") as archive:
            for member in archive:
                archive_name = member.name.rstrip("/") if member.isdir() else member.name
                if archive_name == prefix[:-1] and member.isdir():
                    name = ""
                elif archive_name.startswith(prefix):
                    name = archive_name[len(prefix):]
                else:
                    raise ValueError(f"Incorrect archive prefix: {member.name!r}")
                if name:
                    pure_name = PurePosixPath(name)
                    if pure_name.is_absolute() or ".." in pure_name.parts or str(pure_name) != name:
                        raise ValueError(f"Unsafe archive path: {member.name!r}")
                if name in seen:
                    raise ValueError(f"Duplicate archived entry: {member.name!r}")
                seen.add(name)
                if member.isdir():
                    if name not in directories or member.mode != 0o755 or member.size != 0:
                        raise ValueError(f"Unexpected archived directory: {member.name!r}")
                    continue
                expected = remaining.pop(name, None)
                if archived_blob(archive, member) != expected:
                    mismatches.append(name)
                symlinks += member.issym()
                file_bytes += member.size
            if archive.pax_headers.get("comment") != commit:
                raise ValueError("Archive Git commit header differs")
        # tarfile can stop at the tar end marker before gzip validates its trailer.
        for _ in iter(lambda: stream.read(1024 * 1024), b""):
            pass
    if mismatches or remaining:
        raise ValueError(
            f"{len(mismatches)} changed/unexpected and {len(remaining)} missing entries; "
            f"examples: {mismatches[:5]}, {list(remaining)[:5]}"
        )
    with path.open("rb") as stream:
        sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        **snapshot,
        "archive": path.name,
        "archive_sha256": sha256,
        "archive_bytes": path.stat().st_size,
        "unique_blobs": len({oid for _, oid in entries.values()}),
        "regular_files": len(entries) - symlinks,
        "symlinks": symlinks,
        "regular_file_bytes": file_bytes,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
    print(json.dumps(verify(args.repository, args.archive, snapshot), indent=2))
