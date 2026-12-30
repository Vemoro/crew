#!/usr/bin/env python3
"""Fingerprint selected system data files while the tested OCI image is available."""

import base64
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path


CA_BUNDLE = "etc/ssl/certs/ca-certificates.crt"
OPTIONAL_FILES = ("etc/protocols", "etc/services")
DATA_FILES = (
    CA_BUNDLE,
    "usr/share/zoneinfo/iso3166.tab",
    "usr/share/zoneinfo/zone1970.tab",
    "usr/share/zoneinfo/zone.tab",
    "usr/share/zoneinfo/leap-seconds.list",
    "usr/share/licenses/crew/bun-1.4.5.LICENSE.md",
    "usr/share/licenses/crew/icu-74.2.LICENSE",
    *(f"usr/share/common-licenses/{name}" for name in (
        "Apache-2.0", "Artistic", "BSD", "CC0-1.0", "GFDL-1.2", "GFDL-1.3", "GPL-1", "GPL-2", "GPL-3",
        "LGPL-2", "LGPL-2.1", "LGPL-3", "MPL-1.1", "MPL-2.0",
    )),
)


def collect(candidate, image):
    match = re.fullmatch(r"[^@]+@(sha256:[0-9a-f]{64})", image)
    if not match or match[1] != candidate["digest"]:
        raise ValueError("OCI-Image und Kandidatendigest stimmen nicht überein")
    docker = ("docker", "run", "--rm", "--pull", "never", "--network", "none", "--read-only")
    contents = json.loads(subprocess.check_output((
        *docker, "--entrypoint", "bun", image, "-e", """
        const files = Object.fromEntries(await Promise.all(Bun.argv.slice(1).map(async path => {
          const file = Bun.file('/' + path);
          if (!await file.exists()) return [path, null];
          if (file.size < 1 || file.size > 1024 * 1024) throw new Error('Unexpected size: ' + path);
          return [path, Buffer.from(await file.arrayBuffer()).toString('base64')];
        })));
        const programs = ['posixtz', 'zic', 'zdump'].map(name => Bun.which(name)).filter(Boolean);
        console.log(JSON.stringify({files, programs}));
        """, *DATA_FILES, *OPTIONAL_FILES,
    )))
    if set(contents["files"]) != set(DATA_FILES + OPTIONAL_FILES):
        raise ValueError("Unerwartete Dateien in der Systemdatenprobe")
    files = {}
    missing = []
    for path, encoded in contents["files"].items():
        if encoded is None and path in OPTIONAL_FILES:
            missing.append(path)
            continue
        content = base64.b64decode(encoded, validate=True) if encoded is not None else b""
        if not 0 < len(content) <= 1024 * 1024:
            raise ValueError(f"Unerwartete Quelldatei im OCI-Image: {path}")
        files[path] = {"size": len(content), "sha256": hashlib.sha256(content).hexdigest()}
        if path == CA_BUNDLE:
            certs = re.findall(rb"-----BEGIN CERTIFICATE-----\s*(.*?)\s*-----END CERTIFICATE-----", content, re.S)
            fingerprints = [
                hashlib.sha256(base64.b64decode(re.sub(rb"\s+", b"", cert), validate=True)).hexdigest()
                for cert in certs
            ]
            if not fingerprints or len(fingerprints) != len(set(fingerprints)):
                raise ValueError("Leere oder mehrdeutige CA-Zertifikatsliste im OCI-Image")
            files[path]["certificate_der_sha256"] = sorted(fingerprints)
    return {
        "revision": candidate["revision"],
        "digest": candidate["digest"],
        "source_sha256": candidate["source_sha256"],
        "files": files,
        "absent_optional_files": missing,
        "timezone_build_or_utility_programs_in_path": contents["programs"],
    }


if __name__ == "__main__":
    try:
        print(json.dumps(collect(json.loads(Path(sys.argv[1]).read_bytes()), sys.argv[2]), indent=2))
    except (OSError, KeyError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Systemdatenprobe fehlgeschlagen: {error}") from error
