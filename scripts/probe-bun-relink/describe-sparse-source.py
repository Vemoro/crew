#!/usr/bin/env python3
"""Archive an existing sparse checkout using its selected, pinned Git blobs."""

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path


def git(repo, *args, data=None, env=None):
    return subprocess.run(
        ["git", "-C", str(repo), *args], input=data, env=env, check=True, stdout=subprocess.PIPE
    ).stdout


def snapshot(repo, upstream, excluded_blobs, component):
    if git(repo, "rev-parse", "HEAD").decode().strip() != upstream:
        raise ValueError("The checkout must be at the specified full upstream commit")
    if git(repo, "config", "--bool", "core.sparseCheckout").strip() != b"true":
        raise ValueError("A sparse checkout is required")
    git(repo, "diff", "--cached", "--quiet", "HEAD")
    upstream_tree = git(repo, "rev-parse", f"{upstream}^{{tree}}").decode().strip()
    excluded_tree = b"LayoutTests/" if component == "webkit" else b"test/"
    selected = []
    omitted = 0
    for entry in git(repo, "ls-files", "--stage", "-t", "-z").split(b"\0")[:-1]:
        status, mode, oid, rest = entry.split(b" ", 3)
        stage, name = rest.split(b"\t", 1)
        if stage != b"0" or mode not in (b"100644", b"100755", b"120000"):
            raise ValueError(f"Unsupported index entry: {entry!r}")
        if status == b"S":
            omitted += 1
            continue
        if status != b"H" or oid in excluded_blobs or name.startswith(excluded_tree):
            raise ValueError(f"Unexpected selected Git entry: {name!r}")
        selected.append(mode + b" " + oid + b"\t" + name + b"\0")
    if not selected or not omitted:
        raise ValueError("Expected both selected and omitted files")
    timestamp = git(repo, "show", "-s", "--format=%cI", upstream).decode().strip()
    with tempfile.TemporaryDirectory() as temp_dir:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(temp_dir) / "index"), GIT_NO_LAZY_FETCH="1")
        git(repo, "update-index", "-z", "--index-info", data=b"".join(selected), env=env)
        tree = git(repo, "write-tree", env=env).decode().strip()
        for role in ("AUTHOR", "COMMITTER"):
            env[f"GIT_{role}_NAME"] = "Crew source archive"
            env[f"GIT_{role}_EMAIL"] = "source-archive@example.invalid"
            env[f"GIT_{role}_DATE"] = timestamp
        derived = git(
            repo, "-c", "commit.gpgsign=false", "commit-tree", tree, "-p", upstream,
            "-m", f"{component} sparse build inputs from {upstream}", env=env,
        ).decode().strip()
    return {
        "component": component,
        "upstream_commit": upstream,
        "upstream_tree": upstream_tree,
        "archive_commit": derived,
        "archive_tree": tree,
        "selected_paths": len(selected),
        "omitted_paths": omitted,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", type=Path)
    parser.add_argument("upstream_commit")
    parser.add_argument("excluded_blobs", type=Path)
    parser.add_argument("--component", choices=("bun", "webkit"), required=True)
    args = parser.parse_args()
    blocked = set(args.excluded_blobs.read_bytes().split())
    print(json.dumps(snapshot(args.repository, args.upstream_commit, blocked, args.component), indent=2))
