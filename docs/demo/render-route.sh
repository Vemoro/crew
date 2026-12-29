#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || ! "$1" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ || ! "$2" =~ ^[a-f0-9]{32}$ ]]; then
    echo 'Aufruf: render-route.sh DEMO-ALIAS GENERATION closed|open' >&2
    exit 2
fi

case "$3" in
    closed) public_closed=1 ;;
    open) public_closed=0 ;;
    *) echo 'Der Besucherzugang benötigt den Zustand closed oder open.' >&2; exit 2 ;;
esac

cat <<EOF
upstream crew_demo_backend {
    server $1:8080;
}

map \$crew_demo_checked_generation \$crew_demo_target {
    default "";
    "$2" http://crew_demo_backend;
}

map \$host \$crew_demo_public_closed {
    default $public_closed;
}
EOF
