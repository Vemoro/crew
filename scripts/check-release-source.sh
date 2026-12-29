#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/container-login.sh"

package=$(cd "$1" && pwd)
temp_root=$(cd "${TMPDIR:-/tmp}" && pwd -P)
workspace=$(mktemp -d "$temp_root/crew-package.XXXXXX")
project="crew-package-$(bun -e 'console.log(crypto.randomUUID().slice(0, 8))')"
compose_file=
cleanup() {
  if [[ -n "$compose_file" ]]; then
    docker compose -f "$compose_file" -p "$project" down -v --remove-orphans --rmi local
  fi
  case "$(cd "$workspace" && pwd -P)" in
    "$temp_root"/crew-package.*) rm -rf -- "$workspace" ;;
  esac
}
trap cleanup EXIT

cd "$package"
sha256sum --check --strict SHA256SUMS
read -r checksum archive < SHA256SUMS
[[ "$archive" =~ ^crew-([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)-([0-9a-f]{40})\.tar\.gz$ ]]
version=${BASH_REMATCH[1]}
revision=${BASH_REMATCH[2]}
cp -- "$archive" SHA256SUMS "$workspace"
cd "$workspace"
tar -xzf "$archive"
printf '\001' >> "$archive"
if sha256sum --check --strict SHA256SUMS >/dev/null 2>&1; then
  echo "Die veränderte Kopie hat die Prüfsummenprüfung bestanden." >&2
  exit 1
fi
cd "crew-$revision"
test -f LICENSE
test -f CHANGELOG.md
test -f docs/installation.md

crew_password=$(bun -e 'console.log(crypto.randomUUID())')
export CREW_DB_PASSWORD="$(bun -e 'console.log(crypto.randomUUID())')"
export CREW_AUTH_SECRET="$(bun -e 'console.log(crypto.randomUUID())')"
export CREW_ORIGIN=http://localhost:8080
export CREW_PORT=0
export CREW_REGISTRATION=paused
export CREW_TRUSTED_PROXY=
export CREW_BUILD_COMMIT="$revision"
export CREW_EXPECTED_VERSION="$version" CREW_EXPECTED_COMMIT="$revision"
compose_file="$PWD/compose.yaml"
docker compose -f "$compose_file" -p "$project" up --build -d
wait_for_crew docker compose -f "$compose_file" -p "$project"
create_crew_admin docker compose -f "$compose_file" -p "$project"
check_crew_login docker compose -f "$compose_file" -p "$project"
