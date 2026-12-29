#!/usr/bin/env bash
set -euo pipefail

build_log=$(mktemp)
trap 'rm -f -- "$build_log"' EXIT

metadata_gateway_error() {
  awk '
    /^#[0-9]+ \[internal\] load metadata for / { metadata[$1] = 1 }
    /^#[0-9]+ ERROR:/ {
      if (metadata[$1] && /502 Bad Gateway/) transient = 1
      else other_error = 1
    }
    END { exit !(transient && !other_error) }
  ' "$build_log"
}

for attempt in 1 2 3; do
  if docker build --progress=plain --build-arg CREW_BUILD_COMMIT -t crew-ci . 2>&1 | tee "$build_log"; then
    exit 0
  else
    build_status=$?
  fi

  if [[ $attempt -eq 3 ]] || ! metadata_gateway_error; then
    exit "$build_status"
  fi

  printf 'Registry-Metadaten lieferten HTTP 502. Neuer Containerbau (%d/3).\n' "$((attempt + 1))"
  sleep "$((attempt * 5))"
done
