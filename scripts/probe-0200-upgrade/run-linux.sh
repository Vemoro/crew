#!/usr/bin/env bash
set -euo pipefail
umask 077

readonly candidate_commit=cb550d4bfbb6587f06c5aa338eb2e3b628c20db6
readonly candidate_sha=bab050d21c2db3758001dd905b58f08d360a3ba7b1737b8763317886d44a8c0b
readonly published_commit=9f837d046153f17e642abcd0f48451974e1d1e25
readonly published_sha=8c673f9cd78f7b847a9bab9f3d7892cbe0491b8dae9de248f966ff2850675126
readonly published_file="crew-0.1.3.0-${published_commit}.tar.gz"
readonly candidate_file="crew-0.2.0.0-${candidate_commit}.tar.gz"
readonly release_url='https://github.com/Vemoro/crew/releases/download/v0.1.3.0'
readonly postgres_image='postgres:18-alpine'
readonly db_password='synthetic-crew0200-db'
readonly harness_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly checkout="$(cd -- "${1:?Usage: run-linux.sh CANDIDATE_CHECKOUT NEW_EVIDENCE_DIRECTORY}" && pwd -P)"
mkdir -- "${2:?Usage: run-linux.sh CANDIDATE_CHECKOUT NEW_EVIDENCE_DIRECTORY}"
readonly evidence_dir="$(cd -- "$2" && pwd -P)"

# Keep inherited Crew credentials and unrelated database settings out of subprocesses.
for key in $(compgen -e); do
  case "$key" in
    CREW_*|DATABASE_URL|PG[A-Z]*|BUN_ENV|NODE_ENV|NITRO_*|TEST) unset "$key" ;;
  esac
done
test "$(bun --version)" = '1.4.5'
test "$(git -C "$checkout" rev-parse HEAD)" = "$candidate_commit"
mkdir "$evidence_dir/published" "$evidence_dir/candidate"

(
  cd "$evidence_dir/published"
  curl --fail --silent --show-error --location --remote-name "$release_url/$published_file"
  curl --fail --silent --show-error --location --remote-name "$release_url/SHA256SUMS"
  sha256sum --strict --check SHA256SUMS
  printf '%s  %s\n' "$published_sha" "$published_file" | sha256sum --strict --check
  tar -xzf "$published_file"
)
(
  cd "$checkout"
  "${PROBE_PYTHON:-python3}" scripts/package-release-source.py "$candidate_commit" "$evidence_dir/candidate"
)
(
  cd "$evidence_dir/candidate/crew-0.2.0.0-$candidate_commit"
  sha256sum --strict --check SHA256SUMS
  printf '%s  %s\n' "$candidate_sha" "$candidate_file" | sha256sum --strict --check
  tar -xzf "$candidate_file"
)
export CREW_PUBLISHED_SOURCE="$evidence_dir/published/crew-$published_commit"
readonly candidate_source="$evidence_dir/candidate/crew-0.2.0.0-$candidate_commit/crew-$candidate_commit"

test -f "$CREW_PUBLISHED_SOURCE/package.json"
test -f "$candidate_source/package.json"
if [[ "${3:-}" == --prepare-only ]]; then exit 0; fi

build_archive() (
  cd "$1"
  export CREW_BUILD_COMMIT="$2"
  bun install --frozen-lockfile
  bun run build
)
build_archive "$CREW_PUBLISHED_SOURCE" "$published_commit" 2>&1 | tee "$evidence_dir/published-build.log"
build_archive "$candidate_source" "$candidate_commit" 2>&1 | tee "$evidence_dir/candidate-build.log"

source_db=''
rollback_db=''
cleanup() {
  local result=$?
  trap - EXIT INT TERM
  if [[ -n "$rollback_db" ]]; then docker stop "$rollback_db" >/dev/null || result=1; fi
  if [[ -n "$source_db" ]]; then docker stop "$source_db" >/dev/null || result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker pull "$postgres_image"
docker image inspect "$postgres_image" --format '{{.Id}} {{join .RepoDigests " "}}'
start_db() {
  docker run --detach --rm --pull=never --env "POSTGRES_PASSWORD=$db_password" \
    --publish '127.0.0.1::5432' --tmpfs '/var/lib/postgresql' "$postgres_image"
}
database_url() {
  local container="$1" address
  address="$(docker port "$container" 5432/tcp)"
  [[ "$address" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  for (( attempt=0; attempt<60; attempt++ )); do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then
      printf 'postgres://postgres:%s@%s/postgres\n' "$db_password" "$address"
      return
    fi
    sleep 0.5
  done
  return 1
}
source_db="$(start_db)"
rollback_db="$(start_db)"
CREW_TEST_DATABASE_URL="$(database_url "$source_db")"
CREW_ROLLBACK_DATABASE_URL="$(database_url "$rollback_db")"
export CREW_TEST_DATABASE_URL CREW_ROLLBACK_DATABASE_URL
export CREW_UPGRADE_CONTAINER="$source_db" CREW_ROLLBACK_CONTAINER="$rollback_db"
docker exec "$source_db" postgres --version
cd "$candidate_source"
bun "$harness_dir/upgrade.ts" 2>&1 | tee "$evidence_dir/upgrade.log"
