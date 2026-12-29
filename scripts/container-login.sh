create_crew_admin() {
  CREW_ADMIN_PASSWORD="$crew_password" "$@" run --rm --no-deps -e CREW_ADMIN_PASSWORD crew \
    bun run admin dispo@example.test "Crew Dispo"
}

check_crew_login() {
  local crew_address="http://$("$@" port crew 8080)"
  CREW_SMOKE_ADDRESS="$crew_address" CREW_SMOKE_PASSWORD="$crew_password" bun - <<'BUN'
import assert from 'node:assert/strict';
const origin = process.env.CREW_ORIGIN;
const address = process.env.CREW_SMOKE_ADDRESS;
const response = await fetch(address + '/anmelden', {
  method: 'POST',
  headers: { origin },
  redirect: 'manual',
  body: new URLSearchParams({ email: 'dispo@example.test', password: process.env.CREW_SMOKE_PASSWORD }),
});
assert.equal(response.status, 303);
assert.equal(response.headers.get('location'), '/dispo');
const cookie = response.headers.get('set-cookie').split(';')[0];
const panel = await fetch(address + '/dispo', { headers: { cookie } });
assert.match(await panel.text(), /Personal und Einsätze/);
if (process.env.CREW_EXPECTED_COMMIT) {
  const build = await fetch(address + '/konto/version', { headers: { cookie } });
  assert.equal(build.status, 200);
  const field = (await build.text()).match(/<textarea\b[^>]*\bid="crew-build-info"[^>]*>([^<]*)<\/textarea>/);
  assert.equal(field?.[1], 'Crew ' + process.env.CREW_EXPECTED_VERSION + '\nGit-Commit: ' + process.env.CREW_EXPECTED_COMMIT);
}
BUN
}

wait_for_crew() {
  local crew_address="http://$("$@" port crew 8080)"
  curl --fail --silent --show-error --retry 5 --retry-all-errors --max-time 5 "$crew_address/ready" >/dev/null
}
