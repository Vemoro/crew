#!/usr/bin/env python3
"""Fetch only the blob IDs selected by the configured sparse-checkout rules."""

import subprocess
import sys
from pathlib import Path


def git(repo, *args, data=None):
    return subprocess.check_output(["git", "-C", repo, *args], input=data)


def fetch_selected(repo, commit, blocked):
    entries = {}
    for entry in git(repo, "ls-tree", "-r", "-z", commit).split(b"\0")[:-1]:
        metadata, path = entry.split(b"\t", 1)
        _, kind, oid = metadata.split()
        if kind == b"blob":
            entries[path] = oid
    paths = git(repo, "sparse-checkout", "check-rules", "-z", data=b"\0".join(entries) + b"\0")
    selected = {entries[path] for path in paths.split(b"\0")[:-1]}
    if not selected:
        raise ValueError(f"{repo}: sparse checkout did not select any blobs")
    overlap = selected.intersection(blocked)
    if overlap:
        raise ValueError(f"{repo}: sparse checkout selected {len(overlap)} audited media blobs")
    print(f"{repo}: requesting {len(selected)} selected Git blobs", flush=True)
    git(
        repo, "-c", "protocol.version=2", "fetch", "--quiet", "--filter=blob:none",
        "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "origin", "--stdin",
        data=b"\n".join(sorted(selected)) + b"\n",
    )


if __name__ == "__main__":
    fetch_selected(sys.argv[1], sys.argv[2], set(Path(sys.argv[3]).read_bytes().split()))
