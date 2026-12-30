#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/container-login.sh"

revision=${1:?Git-Commit fehlt}
tag=${2:?Release-Tag fehlt}
output=${3:?Ausgabeverzeichnis fehlt}
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ || ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo 'Git-Commit und vierteiligen Release-Tag angeben.' >&2
  exit 1
fi
test "$(git -C "$root" rev-parse HEAD)" = "$revision"
source_date_epoch=$(git -C "$root" show -s --format=%ct "$revision")
version=$(git -C "$root" show "$revision:package.json" | python3 -c 'import json, sys; print(json.load(sys.stdin)["crewVersion"])')
if [[ "v$version" != "$tag" ]]; then
  echo 'Release-Tag stimmt nicht mit crewVersion im Kandidaten überein.' >&2
  exit 1
fi
approved_digest=${CREW_APPROVED_OCI_DIGEST:-}
if [[ "${CREW_EXPORT_OCI_ARCHIVE:-}" == 1 && ! "$approved_digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo 'OCI-Export benötigt einen vollständigen freigegebenen Image-Digest.' >&2
  exit 1
fi
mkdir -- "$output"
output=$(cd "$output" && pwd)

workspace=$(mktemp -d)
project="crew-oci-$(openssl rand -hex 6)"
registry="$project-registry"
registry_image='registry:3@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586'
trivy_image='aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36'
compose=()
restore=()
cleanup() {
  if (( ${#compose[@]} )); then
    "${restore[@]}" down -v --remove-orphans || true
    "${compose[@]}" down -v --remove-orphans || true
  fi
  docker rm -fv "$registry" >/dev/null 2>&1 || true
  rm -rf -- "$workspace"
}
trap cleanup EXIT

python3 "$root/scripts/package-release-source.py" "$revision" "$workspace/source"
package="$workspace/source/crew-$version-$revision"
archive="crew-$version-$revision.tar.gz"
(cd "$package" && sha256sum --check --strict SHA256SUMS && tar -xzf "$archive" -C "$workspace")
source_dir="$workspace/crew-$revision"
mkdir "$workspace/install" "$workspace/scan"
install="$workspace/install/compose.release.yaml"
cp "$source_dir/compose.release.yaml" "$install"

docker run -d --name "$registry" -p 127.0.0.1::5000 "$registry_image" >/dev/null
registry_address=$(docker port "$registry" 5000/tcp)
curl --fail --silent --show-error --retry 5 --retry-all-errors --max-time 5 "http://$registry_address/v2/" >/dev/null
candidate="$registry_address/crew"
docker buildx build --platform linux/amd64 --provenance=false --sbom=false \
  --output type=registry,oci-mediatypes=true,rewrite-timestamp=true \
  --metadata-file "$workspace/build-metadata.json" --tag "$candidate:$tag" \
  --build-arg "CREW_BUILD_COMMIT=$revision" --build-arg "SOURCE_DATE_EPOCH=$source_date_epoch" \
  --label "org.opencontainers.image.source=https://github.com/Vemoro/crew" \
  --label "org.opencontainers.image.revision=$revision" --label "org.opencontainers.image.version=$version" \
  --label 'org.opencontainers.image.licenses=AGPL-3.0-only' "$source_dir"
digest=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["containerimage.digest"])' < "$workspace/build-metadata.json")
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
if [[ "${CREW_EXPORT_OCI_ARCHIVE:-}" == 1 && "$digest" != "$approved_digest" ]]; then
  printf 'Der gebaute Image-Digest %s weicht vom freigegebenen Digest %s ab.\n' "$digest" "$approved_digest" >&2
  exit 1
fi
crew_image="$candidate@$digest"
export CREW_IMAGE_REPOSITORY="$candidate" CREW_IMAGE_DIGEST="${digest#sha256:}"

scan=(docker run --rm --network host --user "$(id -u):$(id -g)"
  -v "$workspace/scan:/scan" -e TRIVY_CACHE_DIR=/scan/cache "$trivy_image")
if ! "${scan[@]}" image --image-src remote --scanners secret --exit-code 1 \
  --format json --output /scan/secret-findings.json "$crew_image"; then
  echo 'Geheimnisprüfung fehlgeschlagen. Prüfe den Kandidaten vertraulich.' >&2
  exit 1
fi
"${scan[@]}" image --image-src remote --scanners vuln --severity HIGH,CRITICAL --exit-code 1 --exit-on-eol 1 "$crew_image"
"${scan[@]}" image --image-src remote --format cyclonedx --output /scan/crew-sbom.cdx.json "$crew_image"

crew_password=$(openssl rand -hex 32)
export CREW_DB_PASSWORD="$(openssl rand -hex 32)" CREW_AUTH_SECRET="$(openssl rand -hex 32)"
export CREW_ORIGIN=http://localhost:8080 CREW_PORT=0 CREW_REGISTRATION=paused TZ=Europe/Berlin
export CREW_TRUSTED_PROXY= CREW_DESK_ORIGIN= CREW_DESK_READ_TOKEN=
compose=(docker compose --env-file /dev/null -f "$install" -p "$project")
restore=(docker compose --env-file /dev/null -f "$install" -p "$project-restore")
"${compose[@]}" pull
python3 "$root/scripts/check-oci-runtime.py" "$source_dir/Dockerfile" "$crew_image" > "$workspace/runtime.json"
test "$(docker image inspect "$crew_image" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$revision"
test "$(docker image inspect "$crew_image" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')" = "$version"
image_created=$(docker image inspect "$crew_image" --format '{{.Created}}')
docker run --rm --pull never --network none --read-only --entrypoint bun "$crew_image" -e '
  const build = await Bun.file(".output/nitro.json").json();
  const server = await Bun.file(".output/server/index.mjs").arrayBuffer();
  console.log(JSON.stringify({ date: build.date, server_sha256: Bun.SHA256.hash(server, "hex") }));
' > "$workspace/nitro-output.json"
export CREW_EXPECTED_VERSION="$version" CREW_EXPECTED_COMMIT="$revision"
"${compose[@]}" up --no-build --pull never -d
wait_for_crew "${compose[@]}"
create_crew_admin "${compose[@]}"
check_crew_login "${compose[@]}"
"${compose[@]}" restart crew
wait_for_crew "${compose[@]}"
check_crew_login "${compose[@]}"

"${compose[@]}" stop crew
"${compose[@]}" exec -T postgres pg_dump --no-owner --no-acl --username crew --dbname crew > "$workspace/crew.sql"
"${restore[@]}" up --no-build --pull never --wait postgres
"${restore[@]}" exec -T postgres psql -X --single-transaction -v ON_ERROR_STOP=1 --username crew --dbname crew < "$workspace/crew.sql"
"${restore[@]}" run --rm -T --no-deps crew bun run migrate
"${restore[@]}" run --rm -T --no-deps crew bun run admin invalidate-sessions
"${restore[@]}" up --no-build --pull never -d
wait_for_crew "${restore[@]}"
check_crew_login "${restore[@]}"

cp "$workspace/scan/crew-sbom.cdx.json" "$output/"
cp "$install" "$output/compose.release.yaml"
(cd "$output" && sha256sum compose.release.yaml > compose.release.yaml.sha256)
python3 - "$revision" "$tag" "$digest" "$package/SHA256SUMS" "$workspace/runtime.json" \
  "$output/crew-sbom.cdx.json" "$source_date_epoch" "$image_created" "$workspace/nitro-output.json" \
  > "$output/candidate.json" <<'PYTHON'
from datetime import datetime
import hashlib
import json
from pathlib import Path
import sys

revision, tag, digest, checksums, runtime, sbom, epoch, image_created, nitro = sys.argv[1:]
if datetime.fromisoformat(image_created.replace("Z", "+00:00")).timestamp() != int(epoch):
    raise SystemExit("OCI-Erstellungszeit weicht vom Git-Commit-Zeitpunkt ab.")
nitro_output = json.loads(Path(nitro).read_text())
if datetime.fromisoformat(nitro_output["date"].replace("Z", "+00:00")).timestamp() != int(epoch):
    raise SystemExit("Nitro-Builddatum weicht vom Git-Commit-Zeitpunkt ab.")
print(json.dumps({
    "revision": revision,
    "tag": tag,
    "platform": "linux/amd64",
    "digest": digest,
    "source_sha256": Path(checksums).read_text().split()[0],
    "sbom_sha256": hashlib.sha256(Path(sbom).read_bytes()).hexdigest(),
    "source_date_epoch": int(epoch),
    "image_created": image_created,
    "nitro_output": nitro_output,
    "runtime": json.loads(Path(runtime).read_text()),
}, indent=2))
PYTHON
python3 "$root/scripts/inventory-oci-dpkg.py" "http://$registry_address/v2/crew" \
  "$output/candidate.json" "$output/crew-sbom.cdx.json" > "$workspace/dpkg-layer-inventory.json"
mv "$workspace/dpkg-layer-inventory.json" "$output/"
python3 "$root/scripts/check-oci-bundle-notices.py" "$output/candidate.json" "$crew_image" \
  > "$workspace/bundle-license-notices.json"
mv "$workspace/bundle-license-notices.json" "$output/"
docker run --rm --pull never --network none --read-only --entrypoint bun \
  -v "$root/scripts:/probe:ro" -v "$output:/evidence:ro" "$crew_image" \
  /probe/read-oci-npm-notices.ts /evidence/candidate.json /evidence/crew-sbom.cdx.json "$crew_image" \
  > "$workspace/npm-license-inventory.json"
mv "$workspace/npm-license-inventory.json" "$output/"
python3 "$root/scripts/check-oci-system-data.py" "$output/candidate.json" "$crew_image" \
  > "$workspace/system-data-inventory.json"
mv "$workspace/system-data-inventory.json" "$output/"
bash "$root/scripts/check-oci-demo.sh" "$source_dir" "$crew_image" "$workspace/oci-demo-smoke.json"
python3 - "$output/candidate.json" "$workspace/oci-demo-smoke.json" > "$output/oci-demo-smoke.json" <<'PYTHON'
import json
from pathlib import Path
import sys

candidate, demo = (json.loads(Path(path).read_bytes()) for path in sys.argv[1:])
if demo["digest"] != candidate["digest"]:
    raise SystemExit("Demo-Nachweis gehört zu einem anderen OCI-Image.")
demo.update(revision=candidate["revision"], source_sha256=candidate["source_sha256"])
print(json.dumps(demo, indent=2))
PYTHON
if [[ "${CREW_CHECK_OCI_ARCHIVE:-}" == 1 || "${CREW_EXPORT_OCI_ARCHIVE:-}" == 1 ]]; then
  archive_dir="$workspace/oci-archive"
  mkdir "$archive_dir"
  skopeo copy --src-tls-verify=false --preserve-digests --digestfile "$workspace/exported-digest" \
    "docker://$crew_image" "oci-archive:$archive_dir/crew.oci.tar"
  test "$(cat "$workspace/exported-digest")" = "$digest"
  (cd "$archive_dir" && sha256sum crew.oci.tar > crew.oci.tar.sha256)
  python3 "$root/scripts/verify-oci-distribution.py" "$output" "$digest" --archive-directory "$archive_dir"
  if [[ "${CREW_EXPORT_OCI_ARCHIVE:-}" == 1 ]]; then
    mv "$archive_dir/crew.oci.tar" "$archive_dir/crew.oci.tar.sha256" "$output/"
  fi
fi
cat "$output/candidate.json"
