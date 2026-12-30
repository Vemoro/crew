#!/usr/bin/env python3
"""Verify an exported OCI archive against its candidate evidence and expected digest."""

import argparse
import hashlib
import json
import re
import tarfile
from pathlib import Path, PurePosixPath


MANIFEST_TYPE = "application/vnd.oci.image.manifest.v1+json"
EVIDENCE_FILES = (
    "bundle-license-notices.json",
    "npm-license-inventory.json",
    "oci-demo-smoke.json",
)


def stream_sha256(stream):
    checksum = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        checksum.update(block)
    return checksum.hexdigest()


def check_sidecar(folder, name):
    recorded = (folder / f"{name}.sha256").read_text(encoding="ascii").strip()
    with (folder / name).open("rb") as stream:
        if recorded != f"{stream_sha256(stream)}  {name}":
            raise ValueError(f"Prüfsumme stimmt nicht mit {name} überein")


def evidence(folder, expected_digest):
    candidate = json.loads((folder / "candidate.json").read_bytes())
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", expected_digest) or candidate["digest"] != expected_digest:
        raise ValueError("OCI-Kandidat stimmt nicht mit dem erwarteten Image-Digest überein")
    if candidate["platform"] != "linux/amd64":
        raise ValueError("Der Kandidat hat eine abweichende Plattform")
    alpine = "-alpine@" in candidate["runtime"]["base_image"]
    layers_name = "apk-layer-inventory.json" if alpine else "dpkg-layer-inventory.json"
    data_name = "alpine-data-inventory.json" if alpine else "system-data-inventory.json"
    inventories = {}
    for name in (*EVIDENCE_FILES, layers_name, data_name):
        report = json.loads((folder / name).read_bytes())
        if any(report[key] != candidate[key] for key in ("revision", "digest", "source_sha256")):
            raise ValueError(f"{name} gehört zu einem anderen OCI-Kandidaten")
        inventories[name] = report
    if not alpine and inventories[layers_name]["package_format"] != "deb":
        raise ValueError("Der Debian-Kandidat benötigt ein dpkg-Layerinventar")
    for name in (layers_name, "npm-license-inventory.json"):
        if inventories[name]["sbom_sha256"] != candidate["sbom_sha256"]:
            raise ValueError(f"{name} verweist auf eine andere SBOM")
    with (folder / "crew-sbom.cdx.json").open("rb") as stream:
        if stream_sha256(stream) != candidate["sbom_sha256"]:
            raise ValueError("SBOM-Prüfsumme stimmt nicht mit dem OCI-Kandidaten überein")
    check_sidecar(folder, "compose.release.yaml")
    return candidate, inventories[layers_name]["layers"]


def regular_members(archive):
    files = {}
    for member in archive:
        path = PurePosixPath(member.name)
        if member.isdir():
            continue
        if path.is_absolute() or ".." in path.parts or not member.isfile() or path in files:
            raise ValueError("OCI-Archiv enthält einen ungültigen oder doppelten Eintrag")
        files[path] = member
    return files


def read_metadata(archive, files, name):
    member = files[PurePosixPath(name)]
    if not 0 < member.size <= 1024 * 1024:
        raise ValueError(f"Unerwartete Größe der OCI-Metadaten: {name}")
    with archive.extractfile(member) as stream:
        return json.load(stream)


def verify_blob(archive, files, descriptor):
    digest = descriptor["digest"]
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError("OCI-Blob hat einen ungültigen SHA-256-Digest")
    name = f"blobs/sha256/{digest[7:]}"
    member = files[PurePosixPath(name)]
    if member.size != descriptor["size"]:
        raise ValueError(f"OCI-Blob hat eine abweichende Größe: {digest}")
    with archive.extractfile(member) as stream:
        if f"sha256:{stream_sha256(stream)}" != digest:
            raise ValueError(f"OCI-Blob stimmt nicht mit seinem Digest überein: {digest}")
    return name


def verify_archive(path, candidate, expected_layers):
    with tarfile.open(path, mode="r:") as archive:
        files = regular_members(archive)
        layout = read_metadata(archive, files, "oci-layout")
        if layout["imageLayoutVersion"] != "1.0.0":
            raise ValueError("OCI-Archiv hat eine unbekannte Layoutversion")
        index = read_metadata(archive, files, "index.json")
        descriptors = index["manifests"]
        if index["schemaVersion"] != 2 or len(descriptors) != 1:
            raise ValueError("OCI-Archiv muss genau ein Image-Manifest enthalten")
        descriptor = descriptors[0]
        if descriptor["mediaType"] != MANIFEST_TYPE or descriptor["digest"] != candidate["digest"]:
            raise ValueError("OCI-Archiv enthält ein anderes Image als der Nachweis")
        manifest_name = verify_blob(archive, files, descriptor)
        manifest = read_metadata(archive, files, manifest_name)
        if manifest["schemaVersion"] != 2 or [layer["digest"] for layer in manifest["layers"]] != expected_layers:
            raise ValueError("Die Layer im OCI-Archiv stimmen nicht mit dem Layer-Inventar überein")
        config_name = verify_blob(archive, files, manifest["config"])
        config = read_metadata(archive, files, config_name)
        if (config["os"], config["architecture"]) != ("linux", "amd64"):
            raise ValueError("Das archivierte Image hat eine abweichende Plattform")
        labels = config["config"]["Labels"]
        if labels["org.opencontainers.image.revision"] != candidate["revision"]:
            raise ValueError("Der Crew-Commit im archivierten Image weicht ab")
        if "v" + labels["org.opencontainers.image.version"] != candidate["tag"]:
            raise ValueError("Die Crew-Version im archivierten Image weicht ab")
        for layer in manifest["layers"]:
            verify_blob(archive, files, layer)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact_directory", type=Path)
    parser.add_argument("expected_digest", metavar="sha256:DIGEST")
    parser.add_argument("--archive-directory", type=Path)
    args = parser.parse_args()
    folder = args.artifact_directory
    archive_folder = args.archive_directory or folder
    try:
        candidate, layers = evidence(folder, args.expected_digest)
        check_sidecar(archive_folder, "crew.oci.tar")
        verify_archive(archive_folder / "crew.oci.tar", candidate, layers)
    except (OSError, KeyError, ValueError, tarfile.TarError) as error:
        parser.exit(1, f"OCI-Archivprüfung fehlgeschlagen: {error}\n")
    print(f"OCI-Archiv und Nachweise stimmen mit {args.expected_digest} überein.")


if __name__ == "__main__":
    main()
