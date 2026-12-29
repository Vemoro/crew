"""Read the Bun runtime from the image that the OCI candidate checks use."""

import json
from pathlib import Path
import re
import subprocess
import sys


def docker(*args):
    return subprocess.check_output(("docker", *args), text=True).strip()


def inspect(image):
    return json.loads(docker("image", "inspect", image))[0]


def runtime_base(dockerfile):
    stages = re.findall(r"^FROM[ \t]+(\S+)", dockerfile.read_text(encoding="utf-8"), re.MULTILINE | re.IGNORECASE)
    base = stages[-1] if stages else ""
    if not re.fullmatch(r"oven/bun:[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?@sha256:[0-9a-f]{64}", base):
        raise ValueError("Das Bun-Laufzeitimage im Dockerfile braucht eine Version und einen festen Digest.")
    return base


def read_runtime(dockerfile, image):
    if not re.fullmatch(r"[^@]+@sha256:[0-9a-f]{64}", image):
        raise ValueError("Das geprüfte OCI-Image braucht eine Referenz per Digest.")
    candidate = inspect(image)
    if image not in (candidate.get("RepoDigests") or []):
        raise ValueError("Die geladene Image-Referenz stimmt nicht mit dem Kandidaten-Digest überein.")

    base = runtime_base(dockerfile)
    docker("pull", "--platform", "linux/amd64", base)
    upstream = inspect(base)
    base_layers = upstream["RootFS"]["Layers"]
    if not base_layers or candidate["RootFS"]["Layers"][:len(base_layers)] != base_layers:
        raise ValueError("Die Schichten des Kandidaten stimmen nicht mit dem gepinnten Bun-Basisimage überein.")

    run = ("run", "--rm", "--pull", "never", "--network", "none", "--read-only")
    version = docker(*run, "--entrypoint", "bun", image, "--version")
    reported_revision = docker(*run, "--entrypoint", "bun", image, "--revision")
    checksum = docker(*run, "--entrypoint", "sh", image, "-c", 'sha256sum "$(command -v bun)"')
    binary = re.fullmatch(r"([0-9a-f]{64})[ \t]+(/[^\n]+)", checksum)
    if not binary:
        raise ValueError("Die SHA-256-Prüfsumme der ausgeführten Bun-Datei fehlt.")
    expected_version = base.split(":", 1)[1].split("@", 1)[0].split("-", 1)[0]
    labels = upstream["Config"]["Labels"] or {}
    source = "https://github.com/oven-sh/bun"
    upstream_revision = labels.get("org.opencontainers.image.revision", "")
    if version != expected_version:
        raise ValueError("Bun meldet eine andere Version als das gepinnte Laufzeitimage.")
    match = re.fullmatch(re.escape(version) + r"\+([0-9a-f]{9,40})", reported_revision)
    if (labels.get("org.opencontainers.image.source") != source
            or not re.fullmatch(r"[0-9a-f]{40}", upstream_revision)
            or not match or not upstream_revision.startswith(match[1])):
        raise ValueError("Die ausgeführte Bun-Revision lässt sich dem Upstream-Stand nicht zuordnen.")

    return {
        "name": "Bun",
        "version": version,
        "revision": upstream_revision,
        "base_image": base,
        "binary_path": binary[2],
        "binary_sha256": binary[1],
        "source_url": f"{source}/tree/{upstream_revision}",
        "license_url": f"{source}/blob/{upstream_revision}/LICENSE.md",
    }


if __name__ == "__main__":
    try:
        print(json.dumps(read_runtime(Path(sys.argv[1]), sys.argv[2]), indent=2))
    except (ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
