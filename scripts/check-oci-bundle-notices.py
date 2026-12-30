#!/usr/bin/env python3
"""Read the build's Vite license notices from the exact tested OCI image."""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys


ENVIRONMENTS = ("client", "ssr", "nitro")
NOTICE_PATH = "/usr/share/licenses/crew/bundles"


def read_notices(image, environment):
    return subprocess.check_output((
        "docker", "run", "--rm", "--pull", "never", "--network", "none",
        "--read-only", "--entrypoint", "bun", image, "-e",
        "await Bun.write(Bun.stdout, Bun.file(Bun.argv[1]));", f"{NOTICE_PATH}/{environment}.json",
    ))


def collect_notices(candidate, image):
    reference = re.fullmatch(r"[^@]+@(sha256:[0-9a-f]{64})", image)
    if not reference or reference[1] != candidate["digest"]:
        raise ValueError("OCI-Image und Kandidatendigest stimmen nicht überein")

    files = {}
    packages = {}
    for environment in ENVIRONMENTS:
        content = read_notices(image, environment)
        notices = json.loads(content)
        if not isinstance(notices, list) or not notices:
            raise ValueError(f"Lizenzinventar für {environment} fehlt oder ist leer")
        files[environment] = {
            "path": f"{NOTICE_PATH}/{environment}.json",
            "sha256": hashlib.sha256(content).hexdigest(),
            "entries": len(notices),
        }
        for notice in notices:
            if not all(isinstance(notice[field], str) and notice[field].strip()
                       for field in ("name", "version", "identifier", "text")):
                raise ValueError(f"Unvollständiger Lizenzeintrag in {environment}")
            key = (notice["name"], notice["version"])
            record = packages.setdefault(key, {**notice, "environments": []})
            if record["identifier"] != notice["identifier"] or record["text"] != notice["text"]:
                raise ValueError(f"Widersprüchliche Lizenztexte für {key[0]}@{key[1]}")
            if environment in record["environments"]:
                raise ValueError(f"Doppelter Lizenzeintrag in {environment}: {key[0]}@{key[1]}")
            record["environments"].append(environment)

    return {
        "revision": candidate["revision"],
        "digest": candidate["digest"],
        "source_sha256": candidate["source_sha256"],
        "files": files,
        "notices": [packages[key] for key in sorted(packages)],
    }


if __name__ == "__main__":
    try:
        candidate = json.loads(Path(sys.argv[1]).read_bytes())
        print(json.dumps(collect_notices(candidate, sys.argv[2]), indent=2))
    except (OSError, KeyError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Lizenzinventar der Bundles fehlgeschlagen: {error}") from error
