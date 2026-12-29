import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoAllows, demoCheckPath, demoEmail, demoIdentity, demoProxyHeader, demoStartPath, previewBinding } from '../src/server/demo-preview';
import { createCrewHandler } from '../src/server/request';
import { createAccountActions } from '../src/server/accounts';
import { webConfig } from '../src/server/web-config';
import { Pool } from 'pg';

const secret = 'synthetic-crew-demo-binding-secret-418';
const generation = 'a'.repeat(32);
const origin = 'https://crew-demo.example.test';
const env = {
  CREW_ORIGIN: origin, CREW_TRUSTED_PROXY: '192.0.2.10', CREW_REGISTRATION: 'paused',
  CREW_AUTH_SECRET: secret, CREW_DEMO_PREVIEW: 'enabled', CREW_DEMO_GENERATION: generation,
  CREW_DEMO_PREVIEW_PASSWORD: 'synthetic-demo-credential',
};

test('Die Vorschau benötigt ausdrückliche Betriebswerte und beschränkt die Anwendungsrouten', () => {
  assert.equal(webConfig({ ...env, CREW_DEMO_PREVIEW: undefined }).demo, undefined);
  assert.deepEqual(webConfig(env).demo, { generation, password: env.CREW_DEMO_PREVIEW_PASSWORD });
  for (const change of [{ CREW_ORIGIN: 'http://127.0.0.1' }, { CREW_TRUSTED_PROXY: undefined },
    { CREW_REGISTRATION: 'open' }, { CREW_DEMO_GENERATION: 'ungueltig' }, { CREW_DEMO_PREVIEW_PASSWORD: undefined }]) {
    assert.throws(() => webConfig({ ...env, ...change }), /getrennten Demo-Bestand/);
  }
  assert.equal(demoAllows('GET', '/anmelden'), true);
  assert.equal(demoAllows('HEAD', '/schichten/12'), true);
  assert.equal(demoAllows('GET', '/dispo'), false);
  assert.equal(demoAllows('POST', '/anmelden'), false);
  assert.equal(demoAllows('POST', '/qualifikation'), false);
  assert.equal(demoAllows('POST', '/abmelden'), true);
  assert.equal(demoAllows('POST', demoStartPath), true);
});

test('Eine Generationsprüfung scheitert bei falschem Datenbestand, Origin oder Schlüssel', async () => {
  const authId = 'synthetic-staff-auth-id';
  const proof = previewBinding(secret, origin, generation, authId);
  let rows: object[][] = [];
  let queries: { sql: string; arguments: unknown }[] = [];
  const db = { async query(sql: string, args: unknown) {
    queries.push({ sql, arguments: args });
    return { rows: rows.shift() ?? [] };
  } } as unknown as Pool;
  rows = [[{ valid: false }]];
  assert.equal(await demoIdentity(db, secret, origin, generation), undefined);
  assert.equal(queries.length, 1);
  for (const scenario of [
    { secret, origin, generation, matches: true },
    { secret: secret + 'a', origin, generation, matches: false },
    { secret, origin: 'https://wrong.example.test', generation, matches: false },
    { secret, origin, generation: 'b'.repeat(32), matches: false },
  ]) {
    rows = [[{ valid: true }], [{ auth_id: authId, proof }]];
    queries = [];
    assert.equal(await demoIdentity(db, scenario.secret, scenario.origin, scenario.generation, true),
      scenario.matches ? authId : undefined);
    assert.deepEqual(queries[1].arguments, [demoEmail]);
    assert.match(queries[1].sql, /role='staff' AND p.status='active' AND p.access_suspended=0/);
    assert.match(queries[1].sql, /FOR SHARE OF p,b/);
  }
});

test('Ein falsches Ziel und direkter Zugriff auf die Vorschau senden keine Sitzung oder Loginseite zurück', async t => {
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const deniedPool = new Pool({ host: '127.0.0.1', port: 1 });
  t.after(() => deniedPool.end());
  deniedPool.query = () => { throw new Error('Datenbankzugriff vor der Zugriffskontrolle'); };
  const normal = createCrewHandler(deniedPool, deniedPool, webConfig({ ...env, CREW_DEMO_PREVIEW: undefined }));
  const demo = createCrewHandler(deniedPool, deniedPool, webConfig(env));
  for (const response of [
    await normal(new Request(origin + '/anmelden', { headers: { [demoProxyHeader]: '1' } }), '192.0.2.10'),
    await demo(new Request(origin + demoCheckPath), '192.0.2.11'),
    await demo(new Request(origin + '/anmelden', { method: 'POST' }), '192.0.2.10'),
    await demo(new Request(origin + '/interesse', { method: 'POST' }), '192.0.2.10'),
    await demo(new Request(origin + '/dispo'), '192.0.2.10'),
  ]) {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('location'), null);
    assert.equal(await response.text(), '');
  }
});

test('Abgewiesene alte Demo-Formulare verbrauchen das Kontolimit für neue Besucher nicht', async t => {
  const previous = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = previous;
  });
  const authPool = new Pool({ host: '127.0.0.1', port: 1 });
  t.after(() => authPool.end());
  const authId = 'synthetic-staff-auth-id';
  let credentialLookups = 0;
  const connection = {
    release() {},
    async query(sql: string) {
      if (sql.includes('current_database()')) return { rows: [{ valid: true }] };
      if (sql.includes('crew_demo_preview_binding')) {
        return { rows: [{ auth_id: authId, proof: previewBinding(secret, origin, generation, authId) }] };
      }
      if (sql.includes('u.email AS auth_email')) {
        credentialLookups++;
        throw new Error('Zugangsprüfung erreicht');
      }
      return { rows: [] };
    },
  };
  const db = { async connect() { return connection; } } as unknown as Pool;
  const actions = createAccountActions(db, authPool, webConfig(env));
  function start(ip: string, cookie?: string) {
    const headers = { origin, 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}) };
    return actions.submit(new Request(origin + demoStartPath, { method: 'POST', headers }),
      demoStartPath, new FormData(), undefined, env.CREW_TRUSTED_PROXY);
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    await assert.rejects(start('198.51.100.2', '__Secure-crew-auth.session_token=synthetic-expired'),
      /Die bisherige Sitzung wurde inzwischen beendet/);
  }
  await assert.rejects(start('198.51.100.3'), /Zugangsprüfung erreicht/);
  assert.equal(credentialLookups, 1);
});
