#!/usr/bin/env bash
set -Eeuo pipefail
trap 'printf "Demo-Prüfung in Zeile %s fehlgeschlagen.\n" "$LINENO" >&2' ERR

source_dir=${1:?Demo-Quellverzeichnis fehlt}
image=${2:?Crew-Image fehlt}
output=${3:?Nachweisdatei fehlt}
[[ "$image" =~ ^[^@]+@sha256:[a-f0-9]{64}$ ]]
for variable in "${!CREW_@}"; do unset "$variable"; done

workspace=$(mktemp -d)
umask 077
name="crew-oci-demo-$(openssl rand -hex 6)"
hostname=crew-preview.example.test
origin="https://$hostname"
mkdir "$workspace/active" "$workspace/tls"
config="$source_dir/docs/demo"

preview() {
  local generation=$1
  shift
  docker compose --env-file "$workspace/$generation.env" -p "$name-$generation" \
    -f "$source_dir/compose.release.yaml" -f "$config/compose.preview.yaml" -f "$config/compose.isolated.yaml" "$@"
}

proxy() {
  docker compose --env-file "$workspace/proxy.env" -p "$name-proxy" -f "$config/compose.proxy.yaml" "$@"
}

cleanup() {
  if [[ -f "$workspace/proxy.env" ]]; then proxy down || true; fi
  for generation in a b; do
    if [[ -f "$workspace/$generation.env" ]]; then preview "$generation" down -v || true; fi
  done
  rm -rf -- "$workspace"
}
trap cleanup EXIT

write_generation() {
  local slot=$1 subnet=$2 generation=$3
  cat > "$workspace/$slot.env" <<EOF
CREW_IMAGE_REPOSITORY=${image%@*}
CREW_IMAGE_DIGEST=${image##*@sha256:}
CREW_AUTH_SECRET=$(openssl rand -hex 32)
CREW_DB_PASSWORD=$(openssl rand -hex 32)
CREW_ORIGIN=$origin
CREW_TRUSTED_PROXY=172.30.$subnet.2
CREW_DEMO_GENERATION=$generation
CREW_DEMO_PREVIEW_PASSWORD=$(openssl rand -hex 32)
CREW_DEMO_BACKEND_ALIAS=crew-$slot
CREW_DEMO_BACKEND_SUBNET=172.30.$subnet.0/28
CREW_DEMO_BACKEND_POOL=172.30.$subnet.8/29
EOF
}

start_generation() {
  local slot=$1 app database
  preview "$slot" config -q
  preview "$slot" up --no-build --pull never --wait
  app=$(preview "$slot" ps -q crew)
  database=$(preview "$slot" ps -q postgres)
  test "$(docker inspect --format '{{.Config.Image}}' "$app")" = "$image"
  test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$app")" = 0
  test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$database")" = 0
  test "$(docker network inspect --format '{{.Internal}} {{.EnableIPv6}}' "$name-${slot}_default")" = 'true false'
  preview "$slot" run --rm -T --no-deps -e CREW_DEMO_SEED=crew_demo_preview \
    -v "$source_dir/scripts/seed-demo-preview.ts:/app/scripts/seed-demo-preview.ts:ro" \
    crew bun /app/scripts/seed-demo-preview.ts
}

generation_a=$(openssl rand -hex 16)
generation_b=$(openssl rand -hex 16)
write_generation a 101 "$generation_a"
write_generation b 102 "$generation_b"
start_generation a
start_generation b

cat > "$workspace/proxy.env" <<EOF
CREW_DEMO_NETWORK_A=$name-a_default
CREW_DEMO_NETWORK_B=$name-b_default
CREW_DEMO_PROXY_IP_A=172.30.101.2
CREW_DEMO_PROXY_IP_B=172.30.102.2
CREW_DEMO_PROXY_CONFIG_DIR=$workspace/active
CREW_DEMO_TLS_DIR=$workspace/tls
CREW_DEMO_VISITOR_ADDRESS=127.0.0.1
CREW_DEMO_VISITOR_PORT=0
CREW_DEMO_PROBE_PORT=0
EOF

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$hostname" \
  -addext "subjectAltName=DNS:$hostname" -keyout "$workspace/tls/key.pem" -out "$workspace/tls/cert.pem" 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Crew OCI Demo Probe' \
  -addext 'extendedKeyUsage=clientAuth' -keyout "$workspace/probe-key.pem" -out "$workspace/tls/probe-ca.pem" 2>/dev/null
chmod 755 "$workspace/active" "$workspace/tls"
chmod 644 "$workspace/tls/"*.pem
bash "$config/render-route.sh" crew-a "$generation_a" > "$workspace/active/route.conf"
chmod 644 "$workspace/active/route.conf"
proxy config -q
proxy pull
proxy up --no-build --pull never -d

visitor=$(proxy port proxy 8443)
private=$(proxy port proxy 9443)
[[ "$visitor" == 127.0.0.1:* && "$private" == 127.0.0.1:* ]]
tls_client=(curl --silent --show-error --noproxy '*' --max-time 10 --cacert "$workspace/tls/cert.pem")
client=("${tls_client[@]}" --connect-to "$hostname:443:$private")
probe=("${client[@]}" --cert "$workspace/tls/probe-ca.pem" --key "$workspace/probe-key.pem")
public_client=("${tls_client[@]}" --connect-to "$hostname:443:$visitor")

expect_status() {
  local expected=$1 status
  shift
  status=$("$@" -o /dev/null -w '%{http_code}')
  if [[ "$status" != "$expected" ]]; then
    printf 'Demo-Prüfung erwartete HTTP %s, erhielt aber %s.\n' "$expected" "$status" >&2
    return 1
  fi
}

visitor_status=''
for attempt in {1..10}; do
  if visitor_status=$("${public_client[@]}" -o /dev/null -w '%{http_code}' "$origin/anmelden"); then break; fi
  sleep 1
done
test "$visitor_status" = 503
expect_status 400 "${client[@]}" "$origin/anmelden"
"${probe[@]}" --fail "$origin/anmelden" > "$workspace/demo-entry.html"
grep -q 'Personalportal ausprobieren' "$workspace/demo-entry.html"
expect_status 403 "${probe[@]}" "$origin/dispo"

login_and_check() {
  local cookie=$1
  expect_status 303 "${probe[@]}" -c "$cookie" -H "Origin: $origin" --data '' "$origin/demo/start"
  grep -q '#HttpOnly_' "$cookie"
  "${probe[@]}" --fail -b "$cookie" "$origin/" > "$workspace/portal.html"
  grep -q 'Aufbau' "$workspace/portal.html"
  grep -q 'Abbau' "$workspace/portal.html"
  grep -q '80,00' "$workspace/portal.html"
}

login_and_check "$workspace/a.cookie"
bash "$config/render-route.sh" crew-b "$generation_b" > "$workspace/active/route.next"
chmod 644 "$workspace/active/route.next"
mv "$workspace/active/route.next" "$workspace/active/route.conf"
proxy exec -T proxy nginx -t -c /etc/crew-demo/nginx.conf
workers=$(proxy exec -T proxy sh -ec '
  read -r master < /tmp/crew-demo-nginx.pid
  cat "/proc/$master/task/$master/children"
')
read -r -a old_workers <<< "$workers"
(( ${#old_workers[@]} > 0 ))
proxy exec -T proxy nginx -s reload -c /etc/crew-demo/nginx.conf
# A graceful reload briefly lets old and new workers handle independent connections.
drained=false
for attempt in {1..10}; do
  if proxy exec -T proxy sh -ec 'for pid do test ! -d "/proc/$pid" || exit 1; done' sh "${old_workers[@]}"; then
    drained=true
    break
  fi
  sleep 1
done
test "$drained" = true
"${probe[@]}" --fail -b "$workspace/a.cookie" "$origin/" > "$workspace/after-switch.html"
grep -q 'Personalportal ausprobieren' "$workspace/after-switch.html"
login_and_check "$workspace/b.cookie"
expect_status 503 "${public_client[@]}" "$origin/"

python3 - "${image##*@}" > "$output" <<'PYTHON'
import json
import sys

print(json.dumps({
    "digest": sys.argv[1],
    "generations": 2,
    "backend_internal_networks": True,
    "postgres_or_backend_published": False,
    "source_build": False,
    "loopback_visitor_closed": True,
    "private_tls_client_certificate_required": True,
    "read_only_portal_checked": True,
    "old_session_rejected_after_switch": True,
}, indent=2))
PYTHON
