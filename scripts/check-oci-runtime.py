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


def runtime_bases(dockerfile):
    contents = dockerfile.read_text(encoding="utf-8")
    bun_stage = re.search(r"^FROM (\S+) AS bun-base$", contents, re.MULTILINE)
    base_stage = re.search(r"^FROM (\S+) AS chiseled-base$", contents, re.MULTILINE)
    shell_stage = re.search(r"^FROM (\S+) AS shell-source$", contents, re.MULTILINE)
    stages = re.findall(r"^FROM[ \t]+(\S+)", contents, re.MULTILINE)
    bun = bun_stage[1] if bun_stage else ""
    base = base_stage[1] if base_stage else ""
    shell = shell_stage[1] if shell_stage else ""
    if not re.fullmatch(r"oven/bun:[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}", bun):
        raise ValueError("Das Bun-Quellimage braucht eine Version und einen festen Digest.")
    if stages[-1:] != ["chiseled-base"] or not re.fullmatch(
        r"mcr\.microsoft\.com/dotnet/runtime-deps:[0-9.]+-noble-chiseled-extra@sha256:[0-9a-f]{64}", base,
    ):
        raise ValueError("Das Chiseled-Laufzeitimage braucht eine Version und einen festen Digest.")
    if not re.fullmatch(r"ubuntu:24\.04@sha256:[0-9a-f]{64}", shell):
        raise ValueError("Das Ubuntu-Quellimage für Dash braucht einen festen Digest.")
    return base, bun, shell


def bun_binary(image):
    return json.loads(docker(
        "run", "--rm", "--pull", "never", "--network", "none", "--read-only", "--entrypoint", "bun", image, "-e",
        "const path = process.execPath; const binary = await Bun.file(path).arrayBuffer(); "
        "console.log(JSON.stringify({path, sha256: Bun.SHA256.hash(binary, 'hex')}));",
    ))


def read_runtime(dockerfile, image):
    if not re.fullmatch(r"[^@]+@sha256:[0-9a-f]{64}", image):
        raise ValueError("Das geprüfte OCI-Image braucht eine Referenz per Digest.")
    candidate = inspect(image)
    if image not in (candidate.get("RepoDigests") or []):
        raise ValueError("Die geladene Image-Referenz stimmt nicht mit dem Kandidaten-Digest überein.")

    base, bun_source, shell_source = runtime_bases(dockerfile)
    docker("pull", "--platform", "linux/amd64", base)
    base_layers = inspect(base)["RootFS"]["Layers"]
    if not base_layers or candidate["RootFS"]["Layers"][:len(base_layers)] != base_layers:
        raise ValueError("Die Schichten des Kandidaten stimmen nicht mit dem gepinnten Chiseled-Basisimage überein.")

    run = ("run", "--rm", "--pull", "never", "--network", "none", "--read-only")
    version = docker(*run, "--entrypoint", "bun", image, "--version")
    reported_revision = docker(*run, "--entrypoint", "bun", image, "--revision")
    docker("pull", "--platform", "linux/amd64", bun_source)
    binary = bun_binary(image)
    if binary != bun_binary(bun_source):
        raise ValueError("Die ausgeführte Bun-Datei weicht vom gepinnten Bun-Quellimage ab.")
    docker("pull", "--platform", "linux/amd64", shell_source)
    dash_sha256 = docker(
        *run, "--entrypoint", "bun", image, "-e",
        "console.log(Bun.SHA256.hash(await Bun.file('/usr/bin/dash').arrayBuffer(), 'hex'));",
    )
    source_sha256 = docker(*run, "--entrypoint", "sha256sum", shell_source, "/usr/bin/dash").split()[0]
    if dash_sha256 != source_sha256:
        raise ValueError("Dash im Kandidaten weicht vom gepinnten Ubuntu-Quellimage ab.")
    expected_version = bun_source.split(":", 1)[1].split("@", 1)[0]
    labels = inspect(bun_source)["Config"]["Labels"] or {}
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
        "bun_source_image": bun_source,
        "dash_source_image": shell_source,
        "dash_binary_sha256": dash_sha256,
        "binary_path": binary["path"],
        "binary_sha256": binary["sha256"],
        "source_url": f"{source}/tree/{upstream_revision}",
        "license_url": f"{source}/blob/{upstream_revision}/LICENSE.md",
    }


if __name__ == "__main__":
    try:
        print(json.dumps(read_runtime(Path(sys.argv[1]), sys.argv[2]), indent=2))
    except (ValueError, KeyError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
