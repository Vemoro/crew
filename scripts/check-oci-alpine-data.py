#!/usr/bin/env python3
"""Fingerprint selected Alpine data files while the tested OCI image is available."""

import base64
import hashlib
import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path


CA_BUNDLE = "etc/ssl/certs/ca-certificates.crt"
DATA_FILES = (
    "etc/protocols",
    "etc/services",
    CA_BUNDLE,
    "usr/share/zoneinfo/iso3166.tab",
    "usr/share/zoneinfo/zone1970.tab",
    "usr/share/zoneinfo/zone.tab",
    "usr/share/zoneinfo/leap-seconds.list",
)


def collect(candidate, image):
    match = re.fullmatch(r"[^@]+@(sha256:[0-9a-f]{64})", image)
    if not match or match[1] != candidate["digest"]:
        raise ValueError("OCI-Image und Kandidatendigest stimmen nicht überein")
    docker = ("docker", "run", "--rm", "--pull", "never", "--network", "none", "--read-only")
    data = subprocess.check_output((*docker, "--entrypoint", "tar", image, "-cf", "-", "-C", "/", *DATA_FILES))
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        if sorted(archive.getnames()) != sorted(DATA_FILES):
            raise ValueError("Unerwartete Dateien in der Alpine-Datenprobe")
        files = {}
        for path in DATA_FILES:
            member = archive.getmember(path)
            if not member.isfile() or not 0 < member.size <= 1024 * 1024:
                raise ValueError(f"Unerwartete Quelldatei im Alpine-Image: {path}")
            with archive.extractfile(member) as stream:
                content = stream.read()
            files[path] = {"size": len(content), "sha256": hashlib.sha256(content).hexdigest()}
            if path == CA_BUNDLE:
                certs = re.findall(rb"-----BEGIN CERTIFICATE-----\s*(.*?)\s*-----END CERTIFICATE-----", content, re.S)
                fingerprints = [
                    hashlib.sha256(base64.b64decode(re.sub(rb"\s+", b"", cert), validate=True)).hexdigest()
                    for cert in certs
                ]
                if not fingerprints or len(fingerprints) != len(set(fingerprints)):
                    raise ValueError("Leere oder mehrdeutige CA-Zertifikatsliste im Alpine-Image")
                files[path]["certificate_der_sha256"] = sorted(fingerprints)
    programs = subprocess.check_output((
        *docker, "--entrypoint", "sh", image, "-c",
        "for name in posixtz zic zdump; do command -v \"$name\" || :; done",
    ), text=True).splitlines()
    return {
        "revision": candidate["revision"],
        "digest": candidate["digest"],
        "source_sha256": candidate["source_sha256"],
        "files": files,
        "timezone_build_or_utility_programs_in_path": programs,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(collect(json.loads(Path(sys.argv[1]).read_bytes()), sys.argv[2]), indent=2))
    except (OSError, KeyError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Alpine-Datenprobe fehlgeschlagen: {error}") from error
