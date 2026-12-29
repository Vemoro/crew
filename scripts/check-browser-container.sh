#!/usr/bin/env bash
set -euo pipefail

engine=${1:-chromium}
case "$engine" in
  chromium|webkit) ;;
  *) printf 'Unbekannte Browser-Engine: %s\n' "$engine" >&2; exit 2 ;;
esac

mkdir -p build
bun_path=$(readlink -f "$(command -v bun)")
docker run --rm --init --shm-size=1g --network host \
  --user "$(id -u):$(id -g)" --workdir /workspace \
  --env HOME=/tmp --env CREW_BROWSER_ENGINE="$engine" \
  --env CREW_TEST_DATABASE_URL --env CREW_BUILD_COMMIT --env TZ \
  --mount "type=bind,source=$PWD,target=/workspace,readonly" \
  --mount "type=bind,source=$PWD/build,target=/workspace/build" \
  --mount "type=bind,source=$bun_path,target=/usr/local/bin/bun,readonly" \
  "${CREW_PLAYWRIGHT_IMAGE:?Crew-Browser-Image fehlt}" bun run test:browser
