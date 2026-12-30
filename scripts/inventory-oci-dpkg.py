#!/usr/bin/env python3
"""Inventory Debian package versions across the verified layers of a Crew image."""

import argparse
import gzip
import hashlib
import json
import re
import subprocess
import tarfile
from pathlib import Path, PurePosixPath
from urllib.parse import parse_qs, urlsplit
from urllib.request import ProxyHandler, Request, build_opener


MANIFEST = "application/vnd.oci.image.manifest.v1+json"
MANIFEST_TYPES = {MANIFEST, "application/vnd.docker.distribution.manifest.v2+json"}
LAYER_TYPES = {
    "application/vnd.oci.image.layer.v1.tar",
    "application/vnd.oci.image.layer.v1.tar+gzip",
    "application/vnd.docker.image.rootfs.diff.tar.gzip",
}
DATABASE = PurePosixPath("var/lib/dpkg/status")
DATABASE_LIMIT = 16 * 1024 * 1024
REMOVALS = {
    path.with_name(".wh." + path.name)
    for path in (DATABASE, *DATABASE.parents)
    if path.name
} | {path / ".wh..wh..opq" for path in DATABASE.parents}


def digest(value):
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", value):
        raise ValueError(f"Ungültiger OCI-Digest: {value}")
    return value


class CheckedBlob:
    def __init__(self, stream, reference, size=None):
        self.stream = stream
        self.expected_digest = digest(reference)
        self.expected_size = size
        self.checksum = hashlib.sha256()
        self.size = 0

    def read(self, size):
        chunk = self.stream.read(size)
        self.checksum.update(chunk)
        self.size += len(chunk)
        return chunk

    def verify(self):
        while self.read(1024 * 1024):
            pass
        size_matches = self.expected_size is None or self.size == self.expected_size
        if not size_matches or f"sha256:{self.checksum.hexdigest()}" != self.expected_digest:
            raise ValueError(f"OCI-Blob stimmt nicht mit seinem Deskriptor überein: {self.expected_digest}")


def get(opener, base_url, resource, reference, accept=None):
    headers = {"Accept": accept} if accept else {}
    return opener.open(Request(f"{base_url}/{resource}/{digest(reference)}", headers=headers), timeout=30)


def manifest(opener, url, reference):
    with get(opener, url, "manifests", reference, ", ".join(sorted(MANIFEST_TYPES))) as response:
        body = response.read(1024 * 1024 + 1)
    if len(body) > 1024 * 1024 or f"sha256:{hashlib.sha256(body).hexdigest()}" != reference:
        raise ValueError("OCI-Manifest stimmt nicht mit dem angeforderten Digest überein")
    document = json.loads(body)
    if document.get("mediaType") not in MANIFEST_TYPES or document["schemaVersion"] != 2:
        raise ValueError("OCI-Inventar benötigt das Manifest eines einzelnen Images")
    return document


def json_blob(opener, url, descriptor):
    if not 0 < descriptor["size"] <= 1024 * 1024:
        raise ValueError("Unerwartete Größe der Image-Konfiguration")
    with get(opener, url, "blobs", descriptor["digest"]) as response:
        blob = CheckedBlob(response, descriptor["digest"], descriptor["size"])
        body = blob.read(descriptor["size"])
        blob.verify()
    return json.loads(body)


def layer_entry(archive, entry, path, contents=None):
    fingerprint = {
        "path": str(path),
        "type": entry.type.decode("ascii"),
        "mode": entry.mode,
        "uid": entry.uid,
        "gid": entry.gid,
        "mtime": entry.mtime,
        "size": entry.size,
    }
    if entry.pax_headers:
        encoded = json.dumps(entry.pax_headers, sort_keys=True).encode()
        fingerprint["pax_sha256"] = hashlib.sha256(encoded).hexdigest()
    if entry.islnk() or entry.issym():
        fingerprint["target"] = entry.linkname
    elif contents is not None:
        fingerprint["sha256"] = hashlib.sha256(contents).hexdigest()
    elif entry.isfile():
        checksum = hashlib.sha256()
        with archive.extractfile(entry) as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                checksum.update(block)
        fingerprint["sha256"] = checksum.hexdigest()
    return fingerprint


def layer_changes(opener, url, descriptor, diff_id, inspect_files=False):
    if descriptor["mediaType"] not in LAYER_TYPES:
        raise ValueError(f"Nicht unterstütztes Layer-Format: {descriptor['mediaType']}")
    removed = False
    database = None
    entries = []
    with get(opener, url, "blobs", descriptor["digest"]) as response:
        blob = CheckedBlob(response, descriptor["digest"], descriptor["size"])
        stream = gzip.GzipFile(fileobj=blob) if descriptor["mediaType"].endswith("gzip") else blob
        changeset = CheckedBlob(stream, diff_id)
        with tarfile.open(fileobj=changeset, mode="r|") as archive:
            for entry in archive:
                path = PurePosixPath(entry.name.lstrip("/"))
                if path in REMOVALS:
                    removed = True
                if path in DATABASE.parents and not entry.isdir():
                    raise ValueError(f"Unerwarteter Typ für dpkg-Datenbankpfad: {entry.name}")
                if path != DATABASE:
                    if inspect_files:
                        entries.append(layer_entry(archive, entry, path))
                    continue
                if database is not None or not entry.isfile() or entry.size > DATABASE_LIMIT:
                    raise ValueError("Unerwarteter dpkg-Datenbankeintrag im Image-Layer")
                with archive.extractfile(entry) as entry_stream:
                    database = entry_stream.read()
                if inspect_files:
                    entries.append(layer_entry(archive, entry, path, database))
        changeset.verify()
        blob.verify()
    return removed, database, entries


def installed_packages(database):
    result = {}
    keys = {"Package", "Version", "Architecture", "Status", "Source"}
    for stanza in re.split(r"\n[ \t]*\n", database.decode("utf-8").replace("\r\n", "\n").strip()):
        record = {}
        for line in stanza.splitlines():
            key, _, value = line.partition(":")
            if key in keys:
                if key in record:
                    raise ValueError(f"Doppeltes Feld in der dpkg-Datenbank: {key}")
                record[key] = value.strip()
        status = record.get("Status", "").split()
        if len(status) != 3:
            raise ValueError("Ungültiger dpkg-Paketstatus")
        if status[2] != "installed":
            continue
        name, version, architecture = (record.get(field) for field in ("Package", "Version", "Architecture"))
        if not all((name, version, architecture)) or (name, architecture) in result:
            raise ValueError("Ungültiger oder doppelter dpkg-Paketeintrag")
        source = re.fullmatch(r"([^\s()]+)(?:\s+\(([^\s()]+)\))?", record.get("Source", name))
        if not source:
            raise ValueError(f"Ungültiges dpkg-Quellpaket: {name}")
        result[name, architecture] = {
            "name": name, "version": version, "architecture": architecture,
            "source_name": source[1], "source_version": source[2] or version,
        }
    return [result[key] for key in sorted(result)]


def package_identities(packages):
    return {(record["name"], record["version"], record["architecture"]) for record in packages}


def sbom_deb_identities(sbom):
    identities = set()
    for component in sbom["components"]:
        purl = component.get("purl", "")
        if not purl.startswith("pkg:deb/"):
            continue
        architectures = parse_qs(urlsplit(purl).query, keep_blank_values=True).get("arch", [])
        if len(architectures) != 1 or not architectures[0]:
            raise ValueError(f"Debian-SBOM-Paket ohne eindeutige Architektur: {component['name']}")
        identities.add((component["name"], component["version"], architectures[0]))
    return identities


def layer_packages(opener, url, layers, diff_ids, base_layer_count, upgrade_positions):
    snapshots = []
    current = []
    base = []
    upgrade_layers = []
    for index, (layer, diff_id) in enumerate(zip(layers, diff_ids, strict=True)):
        inspected = index in upgrade_positions
        removed, database, entries = layer_changes(opener, url, layer, diff_id, inspected)
        if database is not None or removed:
            current = installed_packages(database) if database is not None else []
            snapshots.append({"layer": layer["digest"], "packages": current})
        if index + 1 == base_layer_count:
            base = current
        if inspected:
            upgrade_layers.append({"layer": layer["digest"], "position": index + 1, "entries": entries})
    if not base or not current:
        raise ValueError("dpkg-Paketdatenbank fehlt im Basisimage oder Kandidaten")
    return snapshots, base, current, upgrade_layers


def inventory(opener, url, candidate, base, sbom):
    if candidate["platform"] != "linux/amd64" or (base["Os"], base["Architecture"]) != ("linux", "amd64"):
        raise ValueError("Kandidat und Basis müssen Linux/amd64 sein")
    base_digest = digest(candidate["runtime"]["base_image"].rsplit("@", 1)[1])
    if not any(reference.endswith("@" + base_digest) for reference in base["RepoDigests"]):
        raise ValueError("Die geladene Basis gehört nicht zum gepinnten Digest")
    image = manifest(opener, url, candidate["digest"])
    config = json_blob(opener, url, image["config"])
    if (config["os"], config["architecture"]) != ("linux", "amd64"):
        raise ValueError("OCI-Image hat eine abweichende Plattform")
    if config["config"]["Labels"]["org.opencontainers.image.revision"] != candidate["revision"]:
        raise ValueError("OCI-Image hat einen abweichenden Crew-Commit")

    diff_ids = config["rootfs"]["diff_ids"]
    base_diff_ids = base["RootFS"]["Layers"]
    layers = image["layers"]
    base_count = len(base_diff_ids)
    if not base_count or len(diff_ids) != len(layers) or diff_ids[:base_count] != base_diff_ids:
        raise ValueError("OCI-Image enthält die gepinnten Basis-Layer nicht in der erwarteten Reihenfolge")
    history = [entry for entry in config["history"] if not entry.get("empty_layer")]
    upgrade_positions = {
        index for index, entry in enumerate(history)
        if index >= base_count and "apt-get upgrade -y" in entry.get("created_by", "")
    } if len(history) == len(layers) else set()
    snapshots, base_packages, installed, upgrade_layers = layer_packages(
        opener, url, layers, diff_ids, base_count, upgrade_positions,
    )
    installed_identities = package_identities(installed)
    if installed_identities != sbom_deb_identities(sbom):
        raise ValueError("Installierte Debian-Paketstände weichen von der SBOM des Kandidaten ab")
    if not upgrade_layers:
        raise ValueError("APT-Aktualisierung fehlt in der Schichtfolge")
    all_identities = set().union(*(package_identities(snapshot["packages"]) for snapshot in snapshots))
    return {
        **candidate,
        "base_image_digest": base_digest,
        "base_layer_count": base_count,
        "package_format": "deb",
        "apt_upgrade_layers": upgrade_layers,
        "layers": [layer["digest"] for layer in layers],
        "dpkg_database_snapshots": snapshots,
        "base_packages": base_packages,
        "installed_packages": installed,
        "only_in_earlier_layers": [
            {"name": name, "version": version, "architecture": architecture}
            for name, version, architecture in sorted(all_identities - installed_identities)
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("loopback_repository")
    parser.add_argument("candidate", type=Path)
    parser.add_argument("sbom", type=Path)
    args = parser.parse_args()
    url = urlsplit(args.loopback_repository)
    if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", url.netloc) or url.scheme != "http" or url.path != "/v2/crew":
        parser.error("Die temporäre OCI-Registry auf Loopback angeben")
    try:
        candidate = json.loads(args.candidate.read_bytes())
        sbom = args.sbom.read_bytes()
        if hashlib.sha256(sbom).hexdigest() != candidate["sbom_sha256"]:
            raise ValueError("SBOM-Prüfsumme stimmt nicht mit dem Kandidaten überein")
        base = subprocess.check_output(("docker", "image", "inspect", candidate["runtime"]["base_image"]))
        report = inventory(
            build_opener(ProxyHandler({})),
            args.loopback_repository,
            candidate,
            json.loads(base)[0],
            json.loads(sbom),
        )
    except (EOFError, OSError, KeyError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"dpkg-Layerinventar fehlgeschlagen: {error}\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
